import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildLineIndex, LineIndex } from "../services/lineIndex";

describe("lineIndex", () => {
  it("indexes line byte offsets and invalid JSON rows", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jsonl-index-"));
    const filePath = join(dir, "sample.jsonl");
    await writeFile(filePath, '{"id":1}\n{bad}\n{"id":3}\n', "utf8");

    try {
      const result = await buildLineIndex({ filePath, chunkSize: 8, blockSize: 2 });
      const index = new LineIndex(result.fileSize, result);
      expect(index.lineCount).toBe(3);
      expect(index.getAnchor(1)).toMatchObject({ lineNumber: 1, start: 0 });
      expect(index.getAnchor(3)).toMatchObject({ lineNumber: 3, start: 15 });
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0].lineNumber).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("can index offsets without validating JSON", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jsonl-fast-index-"));
    const filePath = join(dir, "sample.jsonl");
    await writeFile(filePath, '{"id":1}\n{bad}\n{"id":3}\n', "utf8");

    try {
      const result = await buildLineIndex({ filePath, chunkSize: 8, validateJson: false });
      expect(result.lineCount).toBe(3);
      expect(result.warnings).toHaveLength(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps exact offsets for small in-memory snapshots", () => {
    const index = new LineIndex(24, [
      { lineNumber: 1, start: 0, end: 8 },
      { lineNumber: 2, start: 9, end: 14 },
      { lineNumber: 3, start: 15, end: 23 }
    ]);

    expect(index.getOffset(1)).toMatchObject({ start: 0, end: 8 });
    expect(index.getRange(2, 2)).toEqual([
      { lineNumber: 2, start: 9, end: 14 },
      { lineNumber: 3, start: 15, end: 23 }
    ]);
  });
});
