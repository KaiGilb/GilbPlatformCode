// Regenerates safeHistory.base4ccd.fixtures.mjs: BASE's scanForSecret answer for every input the parity test compares with BASE.
// Usage (from units/claude-code-bridge):  QA_BASE_BRIDGE=<path to 4ccd2960's bridge.mjs> node src/safeHistory.recordBase.mjs
// Get that file with: git show 4ccd2960:units/claude-code-bridge/bridge/bridge.mjs > $TMPDIR/base-bridge.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NEAR_MISSES, WIDER13 } from "./safeHistory.fixtures.mjs";
import { CATCH, NOT_CATCH, LOSS, KNOWN_PEM, KNOWN_PROSE } from "./safeHistory.parityRows.mjs";
import { baseKey } from "./safeHistory.baseKey.mjs";

if (!process.env.QA_BASE_BRIDGE) throw new Error("set QA_BASE_BRIDGE=<path to 4ccd2960's bridge.mjs>");
const BASE = await import(pathToFileURL(path.resolve(process.env.QA_BASE_BRIDGE)).href);
const here = path.dirname(fileURLToPath(import.meta.url));

const inputs = [
  ...CATCH.map((r) => [`catch ${r[0]}`, r[5] ?? "x.txt", r[1]]),
  ...NOT_CATCH.map((r) => [`not ${r[0]}`, "x.txt", r[1]]),
  ...WIDER13.map((r) => [`wider ${r[0]}`, r[1], r[2]]),
  ...NEAR_MISSES.map((r) => [`near ${r[0]}`, "x.txt", r[1]]),
  ["loss", "x.txt", LOSS],
  ["known pem", "k.txt", KNOWN_PEM],
  ["known prose", "k.txt", KNOWN_PROSE],
];
const seen = new Set();
const rows = [];
for (const [label, file, text] of inputs) {
  const buf = Buffer.isBuffer(text) ? text : Buffer.from(text);
  const key = baseKey(file, buf);
  if (seen.has(key)) continue;
  seen.add(key);
  rows.push([label, key, BASE.scanForSecret(file, buf)]);
}
const out = `// Recorded from 4ccd2960's committed bridge.mjs on 2026-12-05: BASE.scanForSecret(file, content) for every input the parity test compares with BASE.
// Plain data. [label, key (see safeHistory.baseKey.mjs), answer]. Used by safeHistory.parity.qa.test.mjs when 4ccd2960 is not reachable (CI) and QA_BASE_BRIDGE is unset.
// Re-record: QA_BASE_BRIDGE=<path to 4ccd2960's bridge.mjs> node src/safeHistory.recordBase.mjs
export const BASE_ANSWERS = ${JSON.stringify(rows, null, 1).replace(/\n\s*/g, " ").replace(/^\[ /, "[\n ").replace(/\], \[/g, "],\n [").replace(/ \]$/, "\n]")};
`;
fs.writeFileSync(path.join(here, "safeHistory.base4ccd.fixtures.mjs"), out);
console.log(`recorded ${rows.length} rows`);
