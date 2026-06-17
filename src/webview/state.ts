import type { ExtensionResponse, WebviewRequest } from "../types";

declare function acquireVsCodeApi(): {
  postMessage(message: WebviewRequest): void;
};

export const vscode = acquireVsCodeApi();

export function send(message: WebviewRequest) {
  vscode.postMessage(message);
}

export function onMessage(handler: (message: ExtensionResponse) => void) {
  window.addEventListener("message", (event: MessageEvent<ExtensionResponse>) => {
    handler(event.data);
  });
}
