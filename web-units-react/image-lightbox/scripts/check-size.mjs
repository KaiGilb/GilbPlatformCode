#!/usr/bin/env node
/**
 * The two files a visitor's browser gets, bundled, minified and gzipped: the starter script (at most
 * 1.5 KB) and the viewer with its styles (at most 8.5 KB). Fails above either.
 * Usage: node scripts/check-size.mjs [starterLimit] [viewerLimit]
 */
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const limits = { "enhance.ts": Number(process.argv[2] ?? 1536), "viewer.ts": Number(process.argv[3] ?? 8704) };
let failed = false;
for (const [file, limit] of Object.entries(limits)) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(`../src/${file}`, import.meta.url))],
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    write: false,
    // The other of the two files is its own download.
    external: [file === "enhance.ts" ? "./viewer" : "./enhance"],
  });
  const code = result.outputFiles[0].contents;
  const gzipped = gzipSync(code, { level: 9 }).length;
  const line = `${file}: ${code.length} bytes minified, ${gzipped} bytes gzipped (limit ${limit})`;
  if (gzipped > limit) {
    failed = true;
    console.error(`Size check FAIL: ${line}`);
  } else {
    console.log(`Size check PASS: ${line}`);
  }
}
if (failed) process.exit(1);
