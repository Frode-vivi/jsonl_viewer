import { open, stat } from "node:fs/promises";
import type { IndexProgress, LineOffset, ParseWarning } from "../types";
import { parseJsonLine } from "./jsonParser";

const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
const DEFAULT_BLOCK_SIZE = 2048;
const INDEX_PROGRESS_BYTES = 64 * 1024 * 1024;

export interface CancellationTokenLike {
  readonly isCancellationRequested: boolean;
}

export interface BuildIndexOptions {
  filePath: string;
  chunkSize?: number;
  blockSize?: number;
  token?: CancellationTokenLike;
  validateJson?: boolean;
  onProgress?: (progress: IndexProgress) => void;
  onIndex?: (snapshot: LineIndexSnapshot) => void;
}

export interface LineIndexSnapshot {
  fileSize: number;
  scannedBytes: number;
  lineCount: number;
  blockSize: number;
  blockStarts: number[];
  complete: boolean;
}

export interface LineIndexResult extends LineIndexSnapshot {
  warnings: ParseWarning[];
}

export interface LineIndexAnchor {
  lineNumber: number;
  start: number;
}

export class LineIndex {
  readonly fileSize: number;
  readonly scannedBytes: number;
  readonly blockSize: number;
  readonly complete: boolean;
  private readonly blockStarts: ArrayLike<number>;
  private readonly exactStarts?: ArrayLike<number>;
  private readonly exactEnds?: ArrayLike<number>;
  private readonly indexedLineCount: number;

  constructor(fileSize: number, source: LineOffset[] | LineIndexSnapshot) {
    this.fileSize = fileSize;

    if (Array.isArray(source)) {
      this.scannedBytes = source.length > 0 ? source[source.length - 1].end : 0;
      this.blockSize = DEFAULT_BLOCK_SIZE;
      this.complete = false;
      this.indexedLineCount = source.length;
      this.exactStarts = source.map((offset) => offset.start);
      this.exactEnds = source.map((offset) => offset.end);
      this.blockStarts = buildBlockStartsFromOffsets(source, this.blockSize);
      return;
    }

    this.scannedBytes = source.scannedBytes;
    this.blockSize = source.blockSize;
    this.complete = source.complete;
    this.indexedLineCount = source.lineCount;
    this.blockStarts = source.blockStarts;
  }

  get lineCount(): number {
    return this.indexedLineCount;
  }

  getOffset(lineNumber: number): LineOffset | undefined {
    if (!this.exactStarts || !this.exactEnds) {
      return undefined;
    }
    const index = lineNumber - 1;
    if (index < 0 || index >= this.exactStarts.length) {
      return undefined;
    }
    return { lineNumber, start: this.exactStarts[index], end: this.exactEnds[index] };
  }

  getRange(startLine: number, limit: number): LineOffset[] {
    if (!this.exactStarts || !this.exactEnds) {
      return [];
    }

    const start = Math.max(1, startLine);
    const end = Math.min(this.exactStarts.length, start + Math.max(0, limit) - 1);
    const result: LineOffset[] = [];
    for (let lineNumber = start; lineNumber <= end; lineNumber += 1) {
      const index = lineNumber - 1;
      result.push({ lineNumber, start: this.exactStarts[index], end: this.exactEnds[index] });
    }
    return result;
  }

  getAnchor(lineNumber: number): LineIndexAnchor | undefined {
    if (lineNumber < 1 || lineNumber > this.indexedLineCount || this.blockStarts.length === 0) {
      return undefined;
    }

    const blockIndex = Math.floor((lineNumber - 1) / this.blockSize);
    const safeBlockIndex = Math.min(blockIndex, this.blockStarts.length - 1);
    return {
      lineNumber: safeBlockIndex * this.blockSize + 1,
      start: this.blockStarts[safeBlockIndex]
    };
  }

  toSnapshot(): LineIndexSnapshot {
    return {
      fileSize: this.fileSize,
      scannedBytes: this.scannedBytes,
      lineCount: this.indexedLineCount,
      blockSize: this.blockSize,
      blockStarts: Array.from({ length: this.blockStarts.length }, (_, index) => this.blockStarts[index]),
      complete: this.complete
    };
  }
}

export async function buildLineIndex(options: BuildIndexOptions): Promise<LineIndexResult> {
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const blockSize = options.blockSize ?? DEFAULT_BLOCK_SIZE;
  const validateJson = options.validateJson ?? true;
  const stats = await stat(options.filePath);
  const file = await open(options.filePath, "r");
  const warnings: ParseWarning[] = [];
  const blockStarts: number[] = [];
  const buffer = Buffer.allocUnsafe(chunkSize);
  let scannedBytes = 0;
  let lineStart = 0;
  let lineCount = 0;
  let carry: Buffer | undefined;
  let lastIndexProgressBytes = 0;

  try {
    while (scannedBytes < stats.size) {
      if (options.token?.isCancellationRequested) {
        break;
      }

      const { bytesRead } = await file.read(buffer, 0, chunkSize, scannedBytes);
      if (bytesRead === 0) {
        break;
      }

      const chunk = buffer.subarray(0, bytesRead);
      const chunkStart = scannedBytes;
      let scanStart = 0;

      if (carry && carry.length > 0) {
        const newlineIndex = chunk.indexOf(10);
        if (newlineIndex === -1) {
          carry = Buffer.concat([carry, chunk]);
          scannedBytes += bytesRead;
          emitProgress(false);
          await yieldToEventLoop();
          continue;
        }

        const lineBuffer = Buffer.concat([carry, chunk.subarray(0, newlineIndex)]);
        pushLine(lineStart, lineBuffer);
        scanStart = newlineIndex + 1;
        lineStart = chunkStart + scanStart;
        carry = undefined;
      }

      let newlineIndex = chunk.indexOf(10, scanStart);
      while (newlineIndex !== -1) {
        const lineBuffer = chunk.subarray(scanStart, newlineIndex);
        pushLine(lineStart, lineBuffer);
        scanStart = newlineIndex + 1;
        lineStart = chunkStart + scanStart;

        newlineIndex = chunk.indexOf(10, scanStart);
      }

      if (scanStart < bytesRead) {
        carry = Buffer.from(chunk.subarray(scanStart, bytesRead));
        lineStart = chunkStart + scanStart;
      }

      scannedBytes += bytesRead;
      emitProgress(false);

      await yieldToEventLoop();
    }

    if (!options.token?.isCancellationRequested && carry && carry.length > 0) {
      pushLine(lineStart, carry);
    }

    const complete = !options.token?.isCancellationRequested;
    emitProgress(complete);

    return { ...snapshot(complete), warnings };
  } finally {
    await file.close();
  }

  function pushLine(start: number, lineBuffer: Buffer) {
    lineCount += 1;
    if ((lineCount - 1) % blockSize === 0) {
      blockStarts.push(start);
    }

    if (validateJson) {
      collectWarning(normalizeLine(lineBuffer), lineCount, warnings);
    }
  }

  function emitProgress(done: boolean) {
    options.onProgress?.({
      fileSize: stats.size,
      scannedBytes: done ? stats.size : scannedBytes,
      indexedLines: lineCount,
      invalidLines: warnings.length,
      done
    });

    if (done || scannedBytes - lastIndexProgressBytes >= INDEX_PROGRESS_BYTES) {
      lastIndexProgressBytes = scannedBytes;
      options.onIndex?.(snapshot(done));
    }
  }

  function snapshot(complete: boolean): LineIndexSnapshot {
    return {
      fileSize: stats.size,
      scannedBytes,
      lineCount,
      blockSize,
      blockStarts: blockStarts.slice(),
      complete
    };
  }
}

function buildBlockStartsFromOffsets(offsets: LineOffset[], blockSize: number): number[] {
  const blockStarts: number[] = [];
  for (let index = 0; index < offsets.length; index += blockSize) {
    blockStarts.push(offsets[index].start);
  }
  return blockStarts;
}

function collectWarning(raw: string, lineNumber: number, warnings: ParseWarning[]) {
  const parsed = parseJsonLine(raw, lineNumber);
  if (!parsed.ok) {
    warnings.push(parsed.warning);
  }
}

function normalizeLine(buffer: Buffer): string {
  const end = buffer.length - trimCarriageReturn(buffer);
  return buffer.subarray(0, end).toString("utf8");
}

function trimCarriageReturn(buffer: Buffer): number {
  return buffer.length > 0 && buffer[buffer.length - 1] === 13 ? 1 : 0;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
