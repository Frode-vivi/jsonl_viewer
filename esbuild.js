const esbuild = require("esbuild");
const fs = require("node:fs/promises");
const path = require("node:path");

const watch = process.argv.includes("--watch");
const production = process.argv.includes("--production");

/** @type {import("esbuild").BuildOptions[]} */
const builds = [
  {
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    platform: "node",
    outfile: "dist/extension.js",
    external: ["vscode"],
    sourcemap: !production,
    minify: production,
    target: "node20"
  },
  {
    entryPoints: ["src/webview/index.ts"],
    bundle: true,
    format: "iife",
    platform: "browser",
    outfile: "dist/webview.js",
    sourcemap: !production,
    minify: production,
    target: "es2022"
  }
];

async function copyAssets() {
  await fs.mkdir("dist", { recursive: true });
  await fs.copyFile(
    path.join("src", "webview", "styles.css"),
    path.join("dist", "webview.css")
  );
}

async function buildOnce() {
  await fs.rm("dist", { recursive: true, force: true });
  await fs.mkdir("dist", { recursive: true });
  await Promise.all(builds.map((options) => esbuild.build(options)));
  await copyAssets();
}

async function buildWatch() {
  await fs.mkdir("dist", { recursive: true });
  const contexts = await Promise.all(builds.map((options) => esbuild.context(options)));
  await Promise.all(contexts.map((context) => context.watch()));
  await copyAssets();
  console.log("Watching extension and webview bundles...");
}

(watch ? buildWatch() : buildOnce()).catch((error) => {
  console.error(error);
  process.exit(1);
});
