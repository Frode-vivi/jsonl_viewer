import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, rename, rm, stat, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FileInfo, IndexProgress, JsonlRow, LineOffset, ParseWarning, RowWindow } from "../types";
import { compactJsonLine, formatJsonLine, inferColumns, parseJsonLine } from "./jsonParser";
import { buildLineIndex, LineIndex, type CancellationTokenLike } from "./lineIndex";

const INITIAL_READ_BYTES = 2 * 1024 * 1024;
const INITIAL_VALID_ROWS = 200;
const DEFAULT_PAGE_SIZE = 100;
const OFFSET_SCAN_CHUNK_SIZE = 512 * 1024;
const PROGRESS_NOTIFY_INTERVAL_MS = 200;

export interface InitialSnapshot {
  fileInfo: FileInfo;
  rows: JsonlRow[];
  warnings: ParseWarning[];
  columns: string[];
  pageSize: number;
}

class MutableCancellationToken implements CancellationTokenLike {
  isCancellationRequested = false;

  cancel() {
    this.isCancellationRequested = true;
  }
}

export class JsonlFileService {
  private index?: LineIndex;
  private warnings: ParseWarning[] = [];
  private indexToken?: MutableCancellationToken;

  constructor(private readonly filePath: string) {}

  async getInitialSnapshot(): Promise<InitialSnapshot> {
    const stats = await stat(this.filePath);
    const file = await open(this.filePath, "r");
    const readLength = Math.min(stats.size, INITIAL_READ_BYTES);
    const buffer = Buffer.alloc(readLength);
    const rows: JsonlRow[] = [];
    const warnings: ParseWarning[] = [];
    const offsets: LineOffset[] = [];

    try {
      const { bytesRead } = await file.read(buffer, 0, readLength, 0);
      let start = 0;
      for (let i = 0; i < bytesRead && rows.length < INITIAL_VALID_ROWS; i += 1) {
        if (buffer[i] !== 10) {
          continue;
        }

        const lineBuffer = buffer.subarray(start, i);
        const raw = normalizeLine(lineBuffer);
        const lineNumber = offsets.length + 1;
        const end = start + lineBuffer.length - trimCarriageReturn(lineBuffer);
        offsets.push({ lineNumber, start, end });
        this.collectRow(raw, lineNumber, rows, warnings);
        start = i + 1;
      }

      if (start < bytesRead && rows.length < INITIAL_VALID_ROWS && bytesRead === stats.size) {
        const lineBuffer = buffer.subarray(start, bytesRead);
        const raw = normalizeLine(lineBuffer);
        const lineNumber = offsets.length + 1;
        offsets.push({ lineNumber, start, end: bytesRead - trimCarriageReturn(lineBuffer) });
        this.collectRow(raw, lineNumber, rows, warnings);
      }
    } finally {
      await file.close();
    }

    this.index = new LineIndex(stats.size, offsets);
    this.warnings = warnings;

    return {
      fileInfo: this.getFileInfo(stats.size),
      rows,
      warnings,
      columns: inferColumns(rows.map((row) => row.value)),
      pageSize: DEFAULT_PAGE_SIZE
    };
  }

  startIndexing(
    onProgress: (progress: IndexProgress, warnings: ParseWarning[]) => void,
    onError?: (error: unknown) => void
  ) {
    this.cancel();
    const token = new MutableCancellationToken();
    this.indexToken = token;
    let lastProgressNotifyAt = 0;

    void buildLineIndex({
      filePath: this.filePath,
      token,
      validateJson: false,
      onIndex: (snapshot) => {
        if (!token.isCancellationRequested) {
          this.index = new LineIndex(snapshot.fileSize, snapshot);
        }
      },
      onProgress: (progress) => {
        const now = Date.now();
        if (progress.done || now - lastProgressNotifyAt >= PROGRESS_NOTIFY_INTERVAL_MS) {
          lastProgressNotifyAt = now;
          onProgress(progress, this.warnings.slice(0, 20));
        }
      }
    })
      .then((result) => {
        if (token.isCancellationRequested) {
          return;
        }
        this.index = new LineIndex(result.fileSize, result);
        this.warnings = result.warnings;
        onProgress(
          {
            fileSize: result.fileSize,
            scannedBytes: result.fileSize,
            indexedLines: result.lineCount,
            invalidLines: result.warnings.length,
            done: true
          },
          result.warnings.slice(0, 20)
        );
      })
      .catch((error) => {
        if (!token.isCancellationRequested) {
          onError?.(error);
        }
      });
  }

  cancel() {
    this.indexToken?.cancel();
  }

  async readRows(startLine: number, limit: number): Promise<RowWindow> {
    const rows: JsonlRow[] = [];
    const warnings: ParseWarning[] = [];
    const requestedEndLine = startLine + Math.max(0, limit) - 1;
    const indexedLines = this.index?.lineCount ?? 0;
    const cappedEndLine = Math.min(requestedEndLine, indexedLines);
    let offsets: LineOffset[] = [];

    if (!this.index || limit <= 0 || startLine > indexedLines) {
      return {
        rows,
        warnings,
        startLine,
        endLine: startLine,
        totalIndexedLines: indexedLines,
        requestedStartLine: startLine,
        indexedEnough: indexedLines >= requestedEndLine
      };
    }

    const file = await open(this.filePath, "r");

    try {
      offsets = await this.resolveRangeOffsets(startLine, cappedEndLine, file);
      await this.readRowsByOffsets(offsets, file, rows, warnings);
    } finally {
      await file.close();
    }

    return {
      rows,
      warnings,
      startLine: offsets[0]?.lineNumber ?? startLine,
      endLine: offsets[offsets.length - 1]?.lineNumber ?? startLine,
      totalIndexedLines: indexedLines,
      requestedStartLine: startLine,
      indexedEnough: indexedLines >= requestedEndLine
    };
  }

  async readWindow(centerLine: number, before: number, after: number): Promise<RowWindow> {
    const startLine = Math.max(1, centerLine - before);
    return this.readRows(startLine, before + after + 1);
  }

  async getEditPayload(lineNumber: number) {
    const offset = await this.requireOffset(lineNumber);
    const raw = await this.readRawByOffset(offset);
    return {
      lineNumber,
      raw,
      formatted: formatJsonLine(raw),
      originalHash: hashLine(raw)
    };
  }

  async saveLine(lineNumber: number, text: string, originalHash: string): Promise<void> {
    const replacement = compactJsonLine(text);
    const replacementLine = replacement.endsWith("\n") ? replacement.slice(0, -1) : replacement;
    const offset = await this.requireOffset(lineNumber);
    const currentRaw = await this.readRawByOffset(offset);

    if (hashLine(currentRaw) !== originalHash) {
      throw new Error("The line changed on disk. Reload it before saving.");
    }

    const replacementLineBuffer = Buffer.from(replacementLine, "utf8");
    if (replacementLineBuffer.length === offset.end - offset.start) {
      const file = await open(this.filePath, "r+");
      try {
        await file.write(replacementLineBuffer, 0, replacementLineBuffer.length, offset.start);
      } finally {
        await file.close();
      }
      return;
    }

    const nextOffset = await this.resolveOffset(lineNumber + 1);
    if (!nextOffset && this.index && !this.index.complete) {
      throw new Error(`Line ${lineNumber + 1} is not indexed yet. Keep indexing before saving this line.`);
    }
    const replaceEndExclusive = nextOffset?.start ?? this.index?.fileSize ?? (await stat(this.filePath)).size;
    const tempPath = join(dirname(this.filePath), `.${basename(this.filePath)}.${randomUUID()}.tmp`);
    const output = createWriteStream(tempPath, { encoding: "utf8" });

    try {
      if (offset.start > 0) {
        await pipeline(createReadStream(this.filePath, { start: 0, end: offset.start - 1 }), output, { end: false });
      }
      output.write(replacement);
      if (replaceEndExclusive < (this.index?.fileSize ?? 0)) {
        await pipeline(
          createReadStream(this.filePath, { start: replaceEndExclusive, end: (this.index?.fileSize ?? 1) - 1 }),
          output,
          { end: false }
        );
      }
      await closeWritable(output);
      await rename(tempPath, this.filePath);
    } catch (error) {
      output.destroy();
      await rm(tempPath, { force: true });
      throw error;
    }
  }

  getColumns(rows: JsonlRow[]): string[] {
    return inferColumns(rows.map((row) => row.value));
  }

  getFileInfo(fileSize?: number): FileInfo {
    return {
      fileName: basename(this.filePath),
      filePath: this.filePath,
      fileSize: fileSize ?? this.index?.fileSize ?? 0,
      indexedLines: this.index?.lineCount ?? 0,
      invalidLines: this.warnings.length
    };
  }

  private async requireOffset(lineNumber: number): Promise<LineOffset> {
    const offset = await this.resolveOffset(lineNumber);
    if (!offset) {
      throw new Error(`Line ${lineNumber} is not indexed yet.`);
    }
    return offset;
  }

  private async resolveOffset(lineNumber: number): Promise<LineOffset | undefined> {
    if (!this.index || lineNumber < 1 || lineNumber > this.index.lineCount) {
      return undefined;
    }

    const exactOffset = this.index.getOffset(lineNumber);
    if (exactOffset) {
      return exactOffset;
    }

    const file = await open(this.filePath, "r");
    try {
      const offsets = await this.resolveRangeOffsets(lineNumber, lineNumber, file);
      return offsets[0];
    } finally {
      await file.close();
    }
  }

  private async resolveRangeOffsets(startLine: number, endLine: number, file: FileHandle): Promise<LineOffset[]> {
    if (!this.index || endLine < startLine) {
      return [];
    }

    const exactOffsets = this.index.getRange(startLine, endLine - startLine + 1);
    if (exactOffsets.length > 0) {
      return exactOffsets;
    }

    const anchor = this.index.getAnchor(startLine);
    if (!anchor) {
      return [];
    }

    return scanOffsetsFromAnchor(file, this.index.fileSize, anchor.lineNumber, anchor.start, startLine, endLine);
  }

  private async readRawByOffset(offset: LineOffset, existingFile?: FileHandle): Promise<string> {
    const length = Math.max(0, offset.end - offset.start);
    const file = existingFile ?? (await open(this.filePath, "r"));
    const buffer = Buffer.alloc(length);
    try {
      await file.read(buffer, 0, length, offset.start);
      return buffer.toString("utf8");
    } finally {
      if (!existingFile) {
        await file.close();
      }
    }
  }

  private async readRowsByOffsets(
    offsets: LineOffset[],
    file: FileHandle,
    rows: JsonlRow[],
    warnings: ParseWarning[]
  ): Promise<void> {
    if (offsets.length === 0) {
      return;
    }

    const first = offsets[0];
    const last = offsets[offsets.length - 1];
    const base = first.start;
    const length = Math.max(0, last.end - base);
    const buffer = Buffer.alloc(length);
    await file.read(buffer, 0, length, base);

    for (const offset of offsets) {
      const raw = buffer.subarray(offset.start - base, offset.end - base).toString("utf8");
      this.collectRow(raw, offset.lineNumber, rows, warnings);
    }
  }

  private collectRow(raw: string, lineNumber: number, rows: JsonlRow[], warnings: ParseWarning[]) {
    const parsed = parseJsonLine(raw, lineNumber);
    if (parsed.ok) {
      rows.push({ lineNumber, value: parsed.value, raw });
    } else {
      warnings.push(parsed.warning);
    }
  }
}

function hashLine(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function normalizeLine(buffer: Buffer): string {
  const end = buffer.length - trimCarriageReturn(buffer);
  return buffer.subarray(0, end).toString("utf8");
}

function trimCarriageReturn(buffer: Buffer): number {
  return buffer.length > 0 && buffer[buffer.length - 1] === 13 ? 1 : 0;
}

async function scanOffsetsFromAnchor(
  file: FileHandle,
  fileSize: number,
  anchorLine: number,
  anchorStart: number,
  startLine: number,
  endLine: number
): Promise<LineOffset[]> {
  const offsets: LineOffset[] = [];
  const buffer = Buffer.allocUnsafe(OFFSET_SCAN_CHUNK_SIZE);
  let currentLine = anchorLine;
  let lineStart = anchorStart;
  let position = anchorStart;
  let previousByte = 0;

  while (position < fileSize && currentLine <= endLine) {
    const bytesToRead = Math.min(buffer.length, fileSize - position);
    const { bytesRead } = await file.read(buffer, 0, bytesToRead, position);
    if (bytesRead === 0) {
      break;
    }

    for (let index = 0; index < bytesRead; index += 1) {
      const byte = buffer[index];
      if (byte === 10) {
        const newlineOffset = position + index;
        const lineEnd = newlineOffset - (previousByte === 13 ? 1 : 0);
        if (currentLine >= startLine) {
          offsets.push({ lineNumber: currentLine, start: lineStart, end: lineEnd });
        }

        currentLine += 1;
        lineStart = newlineOffset + 1;
        if (currentLine > endLine) {
          return offsets;
        }
      }
      previousByte = byte;
    }

    position += bytesRead;
  }

  if (currentLine <= endLine && lineStart < fileSize && currentLine >= startLine) {
    offsets.push({
      lineNumber: currentLine,
      start: lineStart,
      end: fileSize - (previousByte === 13 ? 1 : 0)
    });
  }

  return offsets;
}

function closeWritable(stream: NodeJS.WritableStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.end(() => resolve());
    stream.on("error", reject);
  });
}
