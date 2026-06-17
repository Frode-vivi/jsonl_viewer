import type { JsonValue, JsonlRow } from "../types";
import { escapeHtml } from "./tableView";

export function renderTree(container: HTMLElement, rows: JsonlRow[], onEdit: (lineNumber: number) => void) {
  if (rows.length === 0) {
    container.innerHTML = `<div class="empty">No valid JSON rows in the current window.</div>`;
    return;
  }

  container.innerHTML = rows
    .map(
      (row) => `
        <details class="tree-row">
          <summary>
            <span>Line ${row.lineNumber}</span>
            <button data-edit="${row.lineNumber}">Edit</button>
          </summary>
          ${renderValue(row.value)}
        </details>
      `
    )
    .join("");

  container.querySelectorAll<HTMLButtonElement>("button[data-edit]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      onEdit(Number(button.dataset.edit));
    });
  });
}

function renderValue(value: JsonValue): string {
  if (!value || typeof value !== "object") {
    return `<span class="tree-primitive">${escapeHtml(String(value))}</span>`;
  }

  if (Array.isArray(value)) {
    return `<ol class="tree-list">${value.map((item) => `<li>${renderValue(item)}</li>`).join("")}</ol>`;
  }

  return `
    <dl class="tree-object">
      ${Object.entries(value)
        .map(([key, child]) => `<dt>${escapeHtml(key)}</dt><dd>${renderValue(child)}</dd>`)
        .join("")}
    </dl>
  `;
}
