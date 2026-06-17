import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JsonlFileService } from "../services/jsonlFileService";

describe("JsonlFileService", () => {
  it("reads pages and saves a single edited line", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jsonl-service-"));
    const filePath = join(dir, "sample.jsonl");
    await writeFile(filePath, '{"id":1}\n{"id":2}\n{"id":3}\n', "utf8");

    try {
      const service = new JsonlFileService(filePath);
      await service.getInitialSnapshot();
      await new Promise<void>((resolve) => {
        service.startIndexing((progress) => {
          if (progress.done) {
            resolve();
          }
        });
      });

      const page = await service.readRows(2, 1);
      expect(page.rows[0].lineNumber).toBe(2);

      const edit = await service.getEditPayload(2);
      await service.saveLine(2, '{"id":22,"ok":true}', edit.originalHash);
      expect(await readFile(filePath, "utf8")).toBe('{"id":1}\n{"id":22,"ok":true}\n{"id":3}\n');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads windows from sparse index anchors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jsonl-sparse-service-"));
    const filePath = join(dir, "large-ish.jsonl");
    const lines = Array.from({ length: 3000 }, (_, index) => `{"id":${index + 1}}`).join("\n") + "\n";
    await writeFile(filePath, lines, "utf8");

    try {
      const service = new JsonlFileService(filePath);
      await service.getInitialSnapshot();
      await new Promise<void>((resolve) => {
        service.startIndexing((progress) => {
          if (progress.done) {
            resolve();
          }
        });
      });

      const window = await service.readRows(2500, 2);
      expect(window.rows.map((row) => row.lineNumber)).toEqual([2500, 2501]);
      expect(window.rows.map((row) => row.value)).toEqual([{ id: 2500 }, { id: 2501 }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("keeps paged ranges stable after sparse indexing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jsonl-page-service-"));
    const filePath = join(dir, "paged.jsonl");
    const lines = Array.from({ length: 800 }, (_, index) => `{"id":${index + 1}}`).join("\n") + "\n";
    await writeFile(filePath, lines, "utf8");

    try {
      const service = new JsonlFileService(filePath);
      await service.getInitialSnapshot();
      await new Promise<void>((resolve) => {
        service.startIndexing((progress) => {
          if (progress.done) {
            resolve();
          }
        });
      });

      const page1 = await service.readRows(1, 100);
      const page2 = await service.readRows(101, 100);
      const page3 = await service.readRows(201, 100);
      const page1Again = await service.readRows(1, 100);

      expect(page1.rows).toHaveLength(100);
      expect(page1.rows[0].lineNumber).toBe(1);
      expect(page1.rows.at(-1)?.lineNumber).toBe(100);
      expect(page2.rows[0].lineNumber).toBe(101);
      expect(page2.rows.at(-1)?.lineNumber).toBe(200);
      expect(page3.rows[0].lineNumber).toBe(201);
      expect(page3.rows.at(-1)?.lineNumber).toBe(300);
      expect(page1Again.rows.map((row) => row.lineNumber)).toEqual(page1.rows.map((row) => row.lineNumber));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
