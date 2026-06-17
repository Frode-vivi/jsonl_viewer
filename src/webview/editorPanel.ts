import type { EditPayload } from "../types";

export function renderEditor(
  host: HTMLElement,
  payload: EditPayload,
  onSave: (text: string, originalHash: string) => void,
  onClose: () => void
) {
  host.classList.remove("hidden");
  host.innerHTML = `
    <div class="editor-backdrop"></div>
    <section class="editor-panel" role="dialog" aria-modal="true">
      <header>
        <h2>Edit Line ${payload.lineNumber}</h2>
        <button id="close-editor" title="Close">×</button>
      </header>
      <textarea id="json-editor" spellcheck="false">${escapeTextarea(payload.formatted)}</textarea>
      <div class="editor-error" id="editor-error"></div>
      <footer>
        <button id="cancel-editor">Cancel</button>
        <button id="save-editor" class="primary">Save</button>
      </footer>
    </section>
  `;

  const close = () => {
    host.classList.add("hidden");
    host.innerHTML = "";
    onClose();
  };
  const textarea = host.querySelector<HTMLTextAreaElement>("#json-editor");
  const error = host.querySelector<HTMLElement>("#editor-error");
  host.querySelector("#close-editor")?.addEventListener("click", close);
  host.querySelector("#cancel-editor")?.addEventListener("click", close);
  host.querySelector("#save-editor")?.addEventListener("click", () => {
    if (!textarea || !error) {
      return;
    }
    try {
      JSON.parse(textarea.value);
      error.textContent = "";
      onSave(textarea.value, payload.originalHash);
    } catch (parseError) {
      error.textContent = parseError instanceof Error ? parseError.message : "Invalid JSON.";
    }
  });
}

function escapeTextarea(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
