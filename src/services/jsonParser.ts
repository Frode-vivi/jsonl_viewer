import type { JsonValue, ParseWarning } from "../types";

export interface ParseResult {
  ok: true;
  value: JsonValue;
}

export interface ParseFailure {
  ok: false;
  warning: ParseWarning;
}

export function parseJsonLine(raw: string, lineNumber: number): ParseResult | ParseFailure {
  const text = raw.trim();
  if (text.length === 0) {
    return {
      ok: false,
      warning: {
        lineNumber,
        message: "Empty line is not valid JSON.",
        rawLength: raw.length
      }
    };
  }

  try {
    return { ok: true, value: JSON.parse(text) as JsonValue };
  } catch (error) {
    return {
      ok: false,
      warning: {
        lineNumber,
        message: error instanceof Error ? error.message : "Invalid JSON.",
        rawLength: raw.length
      }
    };
  }
}

export function formatJsonLine(raw: string): string {
  return `${JSON.stringify(JSON.parse(raw), null, 2)}\n`;
}

export function compactJsonLine(text: string): string {
  return `${JSON.stringify(JSON.parse(text))}\n`;
}

export function inferColumns(values: JsonValue[], limit = 24): string[] {
  const counts = new Map<string, number>();

  for (const value of values) {
    for (const key of flattenKeys(value)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([key]) => key);
}

export function getPathValue(value: JsonValue, path: string): JsonValue | undefined {
  const parts = path.split(".");
  let current: JsonValue | undefined = value;

  for (const part of parts) {
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      return undefined;
    }
    current = current[part];
  }

  return current;
}

function flattenKeys(value: JsonValue, prefix = "", depth = 0): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value) || depth >= 3) {
    return prefix ? [prefix] : [];
  }

  const keys: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      keys.push(...flattenKeys(child, path, depth + 1));
    } else {
      keys.push(path);
    }
  }

  return keys;
}
