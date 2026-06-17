import { describe, expect, it } from "vitest";
import { compactJsonLine, inferColumns, parseJsonLine } from "../services/jsonParser";

describe("jsonParser", () => {
  it("parses valid JSONL rows", () => {
    const result = parseJsonLine('{"id":1,"user":{"name":"Ada"}}', 1);
    expect(result.ok).toBe(true);
  });

  it("returns warnings for invalid rows", () => {
    const result = parseJsonLine("{bad", 7);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.warning.lineNumber).toBe(7);
    }
  });

  it("compacts edited JSON to one JSONL line", () => {
    expect(compactJsonLine('{\n  "id": 1\n}')).toBe('{"id":1}\n');
  });

  it("infers nested columns from samples", () => {
    const columns = inferColumns([{ id: 1, user: { name: "Ada" } }], 10);
    expect(columns).toContain("id");
    expect(columns).toContain("user.name");
  });
});
