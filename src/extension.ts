import * as vscode from "vscode";
import type { ExtensionResponse, WebviewRequest } from "./types";
import { EditSessionStore } from "./services/editSession";
import { JsonlFileService } from "./services/jsonlFileService";

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand("jsonlPreview.openPreview", async (resource?: vscode.Uri) => {
      const uri = resource ?? vscode.window.activeTextEditor?.document.uri;
      if (!uri || uri.scheme !== "file") {
        vscode.window.showWarningMessage("Open a local .jsonl file first.");
        return;
      }

      if (!uri.fsPath.toLowerCase().endsWith(".jsonl")) {
        vscode.window.showWarningMessage("JSONL Preview only supports .jsonl files.");
        return;
      }

      await openPreview(context, uri);
    })
  );
}

export function deactivate() {}

async function openPreview(context: vscode.ExtensionContext, uri: vscode.Uri) {
  const panel = vscode.window.createWebviewPanel(
    "jsonlPreview",
    `JSONL Preview: ${uri.fsPath.split(/[\\/]/).pop() ?? "file"}`,
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")]
    }
  );

  const sessions = new EditSessionStore();
  let service = new JsonlFileService(uri.fsPath);
  let latestRowsRequestId = 0;
  panel.webview.html = getWebviewHtml(context, panel.webview);

  panel.onDidDispose(() => {
    service.cancel();
    sessions.clear();
  });

  panel.webview.onDidReceiveMessage(async (message: WebviewRequest) => {
    try {
      switch (message.type) {
        case "ready":
          await sendInitialData(panel, service);
          startIndexing(panel, service);
          break;
        case "getPage": {
          if (isStaleRowsRequest(message.requestId)) {
            break;
          }
          const startLine = Math.max(1, (message.page - 1) * message.pageSize + 1);
          const payload = await service.readRows(startLine, message.pageSize);
          if (message.requestId !== latestRowsRequestId) {
            break;
          }
          post(panel, { type: "rows", payload, columns: service.getColumns(payload.rows), requestId: message.requestId });
          break;
        }
        case "getWindow": {
          if (isStaleRowsRequest(message.requestId)) {
            break;
          }
          const payload = await service.readWindow(message.centerLine, message.before, message.after);
          if (message.requestId !== latestRowsRequestId) {
            break;
          }
          post(panel, { type: "rows", payload, columns: service.getColumns(payload.rows), requestId: message.requestId });
          break;
        }
        case "jumpToLine": {
          if (isStaleRowsRequest(message.requestId)) {
            break;
          }
          const payload = await service.readWindow(message.lineNumber, message.radius, message.radius);
          if (message.requestId !== latestRowsRequestId) {
            break;
          }
          post(panel, { type: "rows", payload, columns: service.getColumns(payload.rows), requestId: message.requestId });
          break;
        }
        case "editLine": {
          const payload = await service.getEditPayload(message.lineNumber);
          sessions.set(payload);
          post(panel, { type: "editData", payload });
          break;
        }
        case "saveLine":
          await service.saveLine(message.lineNumber, message.text, message.originalHash);
          sessions.delete(message.lineNumber);
          post(panel, { type: "saveResult", ok: true, message: "Saved." });
          await sendInitialData(panel, service);
          startIndexing(panel, service);
          break;
        case "refresh":
          service.cancel();
          sessions.clear();
          latestRowsRequestId = 0;
          service = new JsonlFileService(uri.fsPath);
          await sendInitialData(panel, service);
          startIndexing(panel, service);
          break;
        default:
          assertNever(message);
      }
    } catch (error) {
      post(panel, { type: "error", message: formatError(error) });
    }
  });

  function isStaleRowsRequest(requestId: number): boolean {
    if (requestId < latestRowsRequestId) {
      return true;
    }
    latestRowsRequestId = requestId;
    return false;
  }
}

async function sendInitialData(panel: vscode.WebviewPanel, service: JsonlFileService) {
  const snapshot = await service.getInitialSnapshot();
  post(panel, {
    type: "initialData",
    fileInfo: snapshot.fileInfo,
    rows: snapshot.rows,
    warnings: snapshot.warnings,
    columns: snapshot.columns,
    pageSize: snapshot.pageSize
  });
}

function startIndexing(panel: vscode.WebviewPanel, service: JsonlFileService) {
  service.startIndexing(
    (progress, warnings) => {
      post(panel, { type: "indexProgress", progress });
      if (warnings.length > 0) {
        post(panel, { type: "parseWarnings", warnings });
      }
    },
    (error) => {
      post(panel, { type: "error", message: formatError(error) });
    }
  );
}

function post(panel: vscode.WebviewPanel, message: ExtensionResponse) {
  void panel.webview.postMessage(message);
}

function getWebviewHtml(context: vscode.ExtensionContext, webview: vscode.Webview): string {
  const nonce = getNonce();
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "dist", "webview.js"));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "dist", "webview.css"));
  const csp = [
    `default-src 'none'`,
    `style-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
    `img-src ${webview.cspSource} data:`
  ].join("; ");

  return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <link rel="stylesheet" href="${styleUri}">
  <title>JSONL Preview</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

function getNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let nonce = "";
  for (let i = 0; i < 32; i += 1) {
    nonce += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return nonce;
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertNever(value: never): never {
  throw new Error(`Unsupported message: ${JSON.stringify(value)}`);
}
