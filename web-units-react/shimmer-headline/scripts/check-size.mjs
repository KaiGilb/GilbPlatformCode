#!/usr/bin/env node
/**
 * The shimmer script's size in a visitor's browser: bundled, minified and gzipped. Fails above 1 KB.
 * Usage: node scripts/check-size.mjs [limitBytes]
 */
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const limit = Number(process.argv[2] ?? 1024);
const result = await build({
  entryPoints: [fileURLToPath(new URL("../src/enhance.ts", import.meta.url))],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  write: false,
});
const code = result.outputFiles[0].contents;
const gzipped = gzipSync(code, { level: 9 }).length;
const line = `enhance.ts: ${code.length} bytes minified, ${gzipped} bytes gzipped (limit ${limit})`;
if (gzipped > limit) {
  console.error(`Size check FAIL: ${line}`);
  process.exit(1);
}
console.log(`Size check PASS: ${line}`);
