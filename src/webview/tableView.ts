import type { JsonValue, JsonlRow } from "../types";

export function renderTable(container: HTMLElement, rows: JsonlRow[], columns: string[], onEdit: (lineNumber: number) => void) {
  if (rows.length === 0) {
    container.innerHTML = `<div class="empty">No valid JSON rows in the current window.</div>`;
    return;
  }

  const visibleColumns = columns.length > 0 ? columns : ["value"];
  container.innerHTML = `
    <table class="jsonl-table">
      <thead>
        <tr>
          <th class="line-cell">Line</th>
          ${visibleColumns.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}
          <th class="action-cell">Action</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (row) => `
              <tr>
                <td class="line-cell">${row.lineNumber}</td>
                ${visibleColumns.map((column) => renderCell(row.value, column)).join("")}
                <td class="action-cell"><button data-edit="${row.lineNumber}">Edit</button></td>
              </tr>
            `
          )
          .join("")}
      </tbody>
    </table>
  `;

  container.querySelectorAll<HTMLButtonElement>("button[data-edit]").forEach((button) => {
    button.addEventListener("click", () => onEdit(Number(button.dataset.edit)));
  });
}

function renderCell(value: JsonValue, column: string): string {
  const cellValue = column === "value" ? value : getPathValue(value, column);
  const text = stringifyValue(cellValue);
  return `<td title="${escapeHtml(text)}">${escapeHtml(text)}</td>`;
}

function getPathValue(value: JsonValue, path: string): JsonValue | undefined {
  let current: JsonValue | undefined = value;
  for (const part of path.split(".")) {
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function stringifyValue(value: JsonValue | undefined): string {
  if (value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
