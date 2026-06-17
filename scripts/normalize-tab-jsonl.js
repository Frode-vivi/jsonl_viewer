#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const FIELD_SCHEMA = [
  { name: "instance_id", type: "string" },
  { name: "json_dump", type: "string" },
  { name: "image_key", type: "object" },
  { name: "dockerfile", type: "string" },
  { name: "language", type: "string" },
  { name: "base_custom_data", type: "object" },
  { name: "followup_prs", type: "array" }
];

function printUsage() {
  console.log(`Usage:
  node scripts/normalize-tab-jsonl.js <input> <output>

Examples:
  node scripts/normalize-tab-jsonl.js test-fixtures/view.jsonl test-fixtures/view.normalized.jsonl

Input formats supported:
  1. instance_id<TAB>{...json payload...}
  2. instance_id<TAB>json_dump<TAB>image_key<TAB>dockerfile<TAB>language<TAB>base_custom_data<TAB>followup_prs

Output:
  Standard JSONL, one valid JSON object per line.
`);
}

async function main() {
  const [inputPath, outputPath] = process.argv.slice(2);
  if (!inputPath || !outputPath || process.argv.includes("--help")) {
    printUsage();
    process.exit(inputPath && outputPath ? 0 : 1);
  }

  if (path.resolve(inputPath) === path.resolve(outputPath)) {
    throw new Error("Input and output paths must be different.");
  }

  const stats = {
    total: 0,
    written: 0,
    skipped: 0,
    twoColumnPayloadRows: 0,··
    schemaRows: 0
  };

  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });

  const input = fs.createReadStream(inputPath, { encoding: "utf8" });
  const output = fs.createWriteStream(outputPath, { encoding: "utf8" });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  for await (const line of rl) {
    stats.total += 1;
    if (!line.trim()) {
      continue;
    }

    try {
      const record = normalizeLine(line);
      if (record.__format === "two-column-payload") {
        stats.twoColumnPayloadRows += 1;
      } else {
        stats.schemaRows += 1;
      }
      delete record.__format;
      output.write(`${JSON.stringify(record)}\n`);
      stats.written += 1;
    } catch (error) {
      stats.skipped += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Skip line ${stats.total}: ${message}`);
    }
  }

  await closeWritable(output);

  console.error(
    [
      `Done: ${outputPath}`,
      `total=${stats.total}`,
      `written=${stats.written}`,
      `skipped=${stats.skipped}`,
      `two_column_payload=${stats.twoColumnPayloadRows}`,
      `schema_rows=${stats.schemaRows}`
    ].join(" ")
  );
}

function normalizeLine(line) {
  const columns = line.split("\t");

  if (columns.length === 2 && looksLikeJsonObject(columns[1])) {
    try {
      const payload = parseJsonColumn(columns[1], "payload");
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error("Second column must be a JSON object.");
      }

      return normalizeNestedEnvInfo({
        __format: "two-column-payload",
        instance_id: columns[0],
        ...payload
      });
    } catch (error) {
      return {
        __format: "two-column-raw-payload",
        instance_id: columns[0],
        payload_raw: columns[1],
        _parse_errors: [
          {
            field: "payload",
            message: error instanceof Error ? error.message : String(error)
          }
        ]
      };
    }
  }

  if (columns.length < FIELD_SCHEMA.length) {
    throw new Error(`Expected at least ${FIELD_SCHEMA.length} tab-separated columns, got ${columns.length}.`);
  }

  const record = { __format: "schema-row" };
  const parseErrors = [];
  for (let index = 0; index < FIELD_SCHEMA.length; index += 1) {
    const field = FIELD_SCHEMA[index];
    const value = columns[index] ?? "";
    try {
      record[field.name] = normalizeColumn(value, field);
    } catch (error) {
      parseErrors.push({
        field: field.name,
        message: error instanceof Error ? error.message : String(error)
      });
      record[field.name] = field.type === "array" ? [] : field.type === "object" ? {} : value;
      record[`_${field.name}_raw`] = value;
    }
  }

  if (parseErrors.length > 0) {
    record._parse_errors = parseErrors;
  }

  return normalizeNestedEnvInfo(record);
}

function normalizeColumn(value, field) {
  switch (field.type) {
    case "string":
      return value;
    case "object":
      return parseJsonColumn(value, field.name, {});
    case "array":
      return parseJsonColumn(value, field.name, []);
    default:
      throw new Error(`Unsupported field type: ${field.type}`);
  }
}

function parseJsonColumn(value, fieldName, fallback) {
  const text = value.trim();
  if (!text) {
    return fallback;
  }

  try {
    return JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${fieldName}: ${message}`);
  }
}

function normalizeNestedEnvInfo(record) {
  if (!Array.isArray(record.followup_prs)) {
    return record;
  }

  record.followup_prs = record.followup_prs.map((pr) => {
    if (!pr || typeof pr !== "object" || Array.isArray(pr)) {
      return pr;
    }

    if (typeof pr.env_info === "string" && pr.env_info.trim()) {
      try {
        return {
          ...pr,
          env_info: parseJsonColumn(pr.env_info, "followup_prs.*.env_info", {})
        };
      } catch (error) {
        return {
          ...pr,
          _env_info_raw: pr.env_info,
          env_info: {},
          _env_info_parse_error: error instanceof Error ? error.message : String(error)
        };
      }
    }

    return pr;
  });

  return record;
}

function looksLikeJsonObject(value) {
  return value.trimStart().startsWith("{");
}

function closeWritable(stream) {
  return new Promise((resolve, reject) => {
    stream.end(resolve);
    stream.on("error", reject);
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
