import type { EditPayload, FileInfo, JsonlRow, ParseWarning } from "../types";
import { renderEditor } from "./editorPanel";
import { onMessage, send } from "./state";
import { renderTable } from "./tableView";
import { renderTree } from "./treeView";
import { VirtualListController } from "./virtualList";

type ViewMode = "table" | "tree";

interface AppState {
  rows: JsonlRow[];
  columns: string[];
  warnings: ParseWarning[];
  fileInfo?: FileInfo;
  page: number;
  pageSize: number;
  mode: ViewMode;
}

const state: AppState = {
  rows: [],
  columns: [],
  warnings: [],
  page: 1,
  pageSize: 100,
  mode: "table"
};

const app = document.querySelector<HTMLElement>("#app");
if (!app) {
  throw new Error("Missing #app root.");
}

app.innerHTML = `
  <main class="shell">
    <header class="toolbar">
      <div class="title">
        <strong id="file-name">JSONL Preview</strong>
        <span id="file-meta"></span>
      </div>
      <div class="actions">
        <button id="mode-table" class="active">Table</button>
        <button id="mode-tree">Tree</button>
        <button id="refresh">Refresh</button>
      </div>
      <div class="navigation">
        <button id="prev-page">Prev</button>
        <input id="page-input" type="number" min="1" value="1" aria-label="Page">
        <button id="next-page">Next</button>
        <input id="line-input" type="number" min="1" placeholder="Line" aria-label="Line">
        <button id="jump-line">Jump</button>
      </div>
    </header>
    <section id="notice" class="notice"></section>
    <section id="viewport" class="viewport">
      <div id="content"></div>
    </section>
    <footer class="statusbar">
      <span id="index-status">Waiting for file...</span>
      <span id="window-status"></span>
    </footer>
    <div id="editor-host" class="hidden"></div>
  </main>
`;

const content = requireElement("content");
const viewport = requireElement("viewport");
const notice = requireElement("notice");
const indexStatus = requireElement("index-status");
const windowStatus = requireElement("window-status");
const pageInput = requireInput("page-input");
const lineInput = requireInput("line-input");
let latestRowsRequestId = 0;
let requestedInitialFullPage = false;
const virtualList = new VirtualListController(viewport, (request) =>
  sendRowsRequest({ type: "getWindow", ...request })
);

virtualList.attach();
bindEvents();
onMessage((message) => {
  switch (message.type) {
    case "initialData":
      state.fileInfo = message.fileInfo;
      state.rows = message.rows;
      state.columns = message.columns;
      state.warnings = message.warnings;
      state.pageSize = message.pageSize;
      state.page = 1;
      requestedInitialFullPage = false;
      pageInput.value = "1";
      virtualList.reset(1);
      render();
      break;
    case "rows":
      if (message.requestId < latestRowsRequestId) {
        break;
      }
      state.rows = message.payload.rows;
      state.columns = message.columns;
      state.warnings = message.payload.warnings;
      content.classList.remove("loading");
      render();
      if (!message.payload.indexedEnough && message.payload.rows.length === 0) {
        showNotice(
          `Line ${message.payload.requestedStartLine} is not indexed yet. Keep indexing in the background...`,
          "warning"
        );
      }
      windowStatus.textContent = `Rows ${message.payload.startLine}-${message.payload.endLine} of indexed ${message.payload.totalIndexedLines}`;
      break;
    case "indexProgress":
      if (state.fileInfo) {
        state.fileInfo = {
          ...state.fileInfo,
          indexedLines: message.progress.indexedLines,
          invalidLines: message.progress.invalidLines
        };
        updateFileInfo();
      }
      indexStatus.textContent = `${formatBytes(message.progress.scannedBytes)} / ${formatBytes(
        message.progress.fileSize
      )}, indexed ${message.progress.indexedLines}, invalid ${message.progress.invalidLines}${
        message.progress.done ? " (done)" : ""
      }`;
      maybeLoadInitialFullPage(message.progress.indexedLines);
      break;
    case "parseWarnings":
      state.warnings = message.warnings;
      renderWarnings();
      break;
    case "editData":
      openEditor(message.payload);
      break;
    case "saveResult":
      showNotice(message.message, message.ok ? "success" : "error");
      break;
    case "error":
      showNotice(message.message, "error");
      break;
    default:
      assertNever(message);
  }
});

send({ type: "ready" });

function bindEvents() {
  requireElement("mode-table").addEventListener("click", () => {
    state.mode = "table";
    render();
  });
  requireElement("mode-tree").addEventListener("click", () => {
    state.mode = "tree";
    render();
  });
  requireElement("refresh").addEventListener("click", () => send({ type: "refresh" }));
  requireElement("prev-page").addEventListener("click", () => goToPage(Math.max(1, state.page - 1)));
  requireElement("next-page").addEventListener("click", () => goToPage(state.page + 1));
  pageInput.addEventListener("change", () => goToPage(Number(pageInput.value)));
  requireElement("jump-line").addEventListener("click", () => {
    const lineNumber = Number(lineInput.value);
    if (Number.isFinite(lineNumber) && lineNumber > 0) {
      virtualList.reset(lineNumber);
      sendRowsRequest({ type: "jumpToLine", lineNumber, radius: 80 });
    }
  });
}

function render() {
  requireElement("mode-table").classList.toggle("active", state.mode === "table");
  requireElement("mode-tree").classList.toggle("active", state.mode === "tree");
  updateFileInfo();
  renderWarnings();
  if (state.mode === "table") {
    renderTable(content, state.rows, state.columns, requestEdit);
  } else {
    renderTree(content, state.rows, requestEdit);
  }
}

function updateFileInfo() {
  if (!state.fileInfo) {
    return;
  }
  requireElement("file-name").textContent = state.fileInfo.fileName;
  requireElement("file-meta").textContent = `${formatBytes(state.fileInfo.fileSize)} · indexed ${state.fileInfo.indexedLines}`;
}

function renderWarnings() {
  if (state.warnings.length === 0) {
    notice.textContent = "";
    notice.className = "notice";
    return;
  }
  const sample = state.warnings
    .slice(0, 3)
    .map((warning) => `line ${warning.lineNumber}: ${warning.message}`)
    .join("; ");
  showNotice(`Skipped invalid JSON rows. ${sample}`, "warning");
}

function requestEdit(lineNumber: number) {
  send({ type: "editLine", lineNumber });
}

function openEditor(payload: EditPayload) {
  renderEditor(
    requireElement("editor-host"),
    payload,
    (text, originalHash) => send({ type: "saveLine", lineNumber: payload.lineNumber, text, originalHash }),
    () => undefined
  );
}

function goToPage(page: number) {
  state.page = Math.max(1, page);
  requestedInitialFullPage = true;
  pageInput.value = String(state.page);
  virtualList.reset((state.page - 1) * state.pageSize + 1);
  sendRowsRequest({ type: "getPage", page: state.page, pageSize: state.pageSize });
}

function maybeLoadInitialFullPage(indexedLines: number) {
  if (requestedInitialFullPage || state.page !== 1 || state.rows.length >= state.pageSize || indexedLines < state.pageSize) {
    return;
  }

  requestedInitialFullPage = true;
  sendRowsRequest({ type: "getPage", page: 1, pageSize: state.pageSize });
}

function sendRowsRequest(message: { type: "getPage"; page: number; pageSize: number } | { type: "getWindow"; centerLine: number; before: number; after: number } | { type: "jumpToLine"; lineNumber: number; radius: number }) {
  latestRowsRequestId += 1;
  content.classList.add("loading");
  windowStatus.textContent = "Loading requested rows...";
  send({ ...message, requestId: latestRowsRequestId });
}

function showNotice(message: string, kind: "success" | "warning" | "error") {
  notice.textContent = message;
  notice.className = `notice ${kind}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing element #${id}.`);
  }
  return element;
}

function requireInput(id: string): HTMLInputElement {
  return requireElement(id) as HTMLInputElement;
}

function assertNever(value: never): never {
  throw new Error(`Unsupported message: ${JSON.stringify(value)}`);
}
