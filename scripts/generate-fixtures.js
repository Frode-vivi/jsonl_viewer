const fs = require("node:fs");
const path = require("node:path");

const rows = Number(process.argv[2] ?? 10000);
const output = process.argv[3] ?? path.join("test-fixtures", `sample-${rows}.jsonl`);

fs.mkdirSync(path.dirname(output), { recursive: true });

const stream = fs.createWriteStream(output, { encoding: "utf8" });
let index = 0;

function write() {
  while (index < rows) {
    index += 1;
    const record = {
      id: index,
      ts: new Date(1_700_000_000_000 + index * 1000).toISOString(),
      level: index % 11 === 0 ? "warn" : "info",
      user: { id: `u-${index % 1000}`, region: ["apac", "emea", "na"][index % 3] },
      metrics: { latencyMs: index % 997, bytes: 1024 + (index % 8192) },
      message: `Generated JSONL fixture row ${index}`
    };

    if (!stream.write(`${JSON.stringify(record)}\n`)) {
      stream.once("drain", write);
      return;
    }
  }
  stream.end();
}

write();
stream.on("finish", () => {
  console.log(`Wrote ${rows} rows to ${output}`);
});
