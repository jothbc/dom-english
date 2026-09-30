import * as esbuild from "esbuild";
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");

function cleanDist() {
  if (existsSync(dist)) rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });
}

function copyStatic() {
  cpSync(join(root, "public", "manifest.json"), join(dist, "manifest.json"));
  cpSync(join(root, "icons"), join(dist, "icons"), { recursive: true });
  cpSync(join(root, "src", "popup", "popup.html"), join(dist, "popup.html"));
  cpSync(join(root, "src", "popup", "popup.css"), join(dist, "popup.css"));
  cpSync(join(root, "src", "voice", "voice.html"), join(dist, "voice.html"));
  cpSync(join(root, "src", "voice", "voice.css"), join(dist, "voice.css"));
}

const cssLoader = { loader: { ".css": "text" } };

const builds = [
  {
    entryPoints: [join(root, "src/content/content.ts")],
    outfile: join(dist, "content.js"),
    bundle: true,
    format: "iife",
    target: ["chrome110"],
    sourcemap: true,
    logLevel: "info",
    ...cssLoader,
  },
  {
    entryPoints: [join(root, "src/background/service-worker.ts")],
    outfile: join(dist, "background.js"),
    bundle: true,
    format: "esm",
    target: ["chrome110"],
    sourcemap: true,
    logLevel: "info",
    ...cssLoader,
  },
  {
    entryPoints: [join(root, "src/popup/popup.ts")],
    outfile: join(dist, "popup.js"),
    bundle: true,
    format: "esm",
    target: ["chrome110"],
    sourcemap: true,
    logLevel: "info",
    ...cssLoader,
  },
  {
    entryPoints: [join(root, "src/voice/voice.ts")],
    outfile: join(dist, "voice.js"),
    bundle: true,
    format: "esm",
    target: ["chrome110"],
    sourcemap: true,
    logLevel: "info",
    ...cssLoader,
  },
];

async function buildOnce() {
  cleanDist();
  copyStatic();
  await Promise.all(builds.map((o) => esbuild.build(o)));
  const m = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
  if (m.manifest_version !== 3) throw new Error("Invalid manifest");
  writeFileSync(join(dist, ".build-stamp"), new Date().toISOString() + "\n");
  console.log("✓ Built → dist/ (Load unpacked this folder)");
}

async function buildWatch() {
  cleanDist();
  copyStatic();
  const contexts = await Promise.all(builds.map((o) => esbuild.context(o)));
  await Promise.all(contexts.map((c) => c.watch()));
  // Re-copy static on start; for HTML/CSS edits, re-run build or copy manually
  console.log("Watching… reload extension in chrome://extensions after changes.");
}

if (watch) {
  await buildWatch();
} else {
  await buildOnce();
}
