export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface JsonlRow {
  lineNumber: number;
  value: JsonValue;
  raw: string;
}

export interface ParseWarning {
  lineNumber: number;
  message: string;
  rawLength: number;
}

export interface LineOffset {
  lineNumber: number;
  start: number;
  end: number;
}

export interface IndexProgress {
  fileSize: number;
  scannedBytes: number;
  indexedLines: number;
  invalidLines: number;
  done: boolean;
}

export interface FileInfo {
  fileName: string;
  filePath: string;
  fileSize: number;
  indexedLines: number;
  invalidLines: number;
}

export interface RowWindow {
  rows: JsonlRow[];
  warnings: ParseWarning[];
  startLine: number;
  endLine: number;
  totalIndexedLines: number;
  requestedStartLine: number;
  indexedEnough: boolean;
}

export interface EditPayload {
  lineNumber: number;
  raw: string;
  formatted: string;
  originalHash: string;
}

export type WebviewRequest =
  | { type: "ready" }
  | { type: "getPage"; page: number; pageSize: number; requestId: number }
  | { type: "getWindow"; centerLine: number; before: number; after: number; requestId: number }
  | { type: "jumpToLine"; lineNumber: number; radius: number; requestId: number }
  | { type: "editLine"; lineNumber: number }
  | { type: "saveLine"; lineNumber: number; text: string; originalHash: string }
  | { type: "refresh" };

export type ExtensionResponse =
  | {
      type: "initialData";
      fileInfo: FileInfo;
      rows: JsonlRow[];
      warnings: ParseWarning[];
      columns: string[];
      pageSize: number;
    }
  | { type: "rows"; payload: RowWindow; columns: string[]; requestId: number }
  | { type: "indexProgress"; progress: IndexProgress }
  | { type: "parseWarnings"; warnings: ParseWarning[] }
  | { type: "editData"; payload: EditPayload }
  | { type: "saveResult"; ok: boolean; message: string }
  | { type: "error"; message: string };
