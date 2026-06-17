# JSONL Preview

JSONL Preview is a VS Code extension for opening `.jsonl` files in a fast Webview preview without replacing the default text editor.

## Features

- Open JSONL preview from the Explorer context menu or command palette.
- Switch between compact table view and expandable tree view.
- Page through large files and use virtual scrolling windows for continuous browsing.
- Read large files in chunks instead of loading the whole file into memory.
- Show the first records quickly while a background line index is built.
- Skip invalid JSON rows and report their line numbers.
- Edit one JSON record at a time and explicitly save it back to the file.

## Large File Strategy

- Initial preview reads at most 2 MB or 200 valid rows.
- Background indexing scans the file in 4 MB chunks and records line byte offsets.
- Paging and virtual scrolling only request the current window of rows.
- The Webview renders only the current row window to avoid excessive DOM nodes.
- Closing the preview cancels background indexing.

## Editing

Single-line editing is intentionally conservative:

- The editor opens one valid JSON row.
- The extension validates JSON before saving.
- The saved row is compacted to one JSONL line.
- The original line hash is checked before writing to detect external changes.
- Because edited rows can change byte length, the file is rewritten through a temporary file and then atomically replaced.

## Development

This workspace includes a local Node.js installation under `.tools/node`. If your shell cannot find `node` or `npm`, activate it first:

```bash
source ./use-local-node.sh
```

Install dependencies:

```bash
npm install
```

Build:

```bash
npm run compile
```

Run tests:

```bash
npm run test
```

Generate a fixture:

```bash
node scripts/generate-fixtures.js 100000 test-fixtures/sample.jsonl
```

Normalize tab-separated JSON-like data to strict JSONL:

```bash
npm run normalize:tab-jsonl -- test-fixtures/view.jsonl test-fixtures/view.normalized.jsonl
```

The normalizer supports both `instance_id<TAB>{...json payload...}` and the schema-based tab format:

```text
instance_id<TAB>json_dump<TAB>image_key<TAB>dockerfile<TAB>language<TAB>base_custom_data<TAB>followup_prs
```

Launch the extension from VS Code with the Extension Development Host, then right-click a `.jsonl` file and select `Open JSONL Preview`.

## Scope

The first version focuses on fast preview, complete browsing, invalid-row tolerance, and single-row editing. Search, filtering, multi-file preview, and batch editing are left as future extensions.
