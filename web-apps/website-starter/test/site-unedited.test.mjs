// site/ is what the export tool of the private starter repository writes, never edited by hand. The export writes
// site/STARTER-FILES.sha256 (sha256 of every other file); this test fails when a file was changed, added or removed since.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");
const LIST = "STARTER-FILES.sha256";

function all(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...all(full));
    else out.push(relative(SITE, full).split(sep).join("/"));
  }
  return out;
}

test("site/ holds exactly the files the export listed, each byte for byte", () => {
  const listed = new Map();
  for (const line of readFileSync(join(SITE, LIST), "utf8").split("\n").filter(Boolean)) {
    const m = /^([0-9a-f]{64})  (.+)$/.exec(line);
    assert.ok(m, `not a checksum line: ${line}`);
    listed.set(m[2], m[1]);
  }
  const present = all(SITE).filter((f) => f !== LIST).sort();
  assert.deepEqual(present, [...listed.keys()].sort(), "a file was added to or removed from site/ by hand; re-run the export instead");
  for (const f of present) {
    const sum = createHash("sha256").update(readFileSync(join(SITE, f))).digest("hex");
    assert.equal(sum, listed.get(f), `${f} was edited by hand; re-run the export instead (node tools/public-starter/export.mjs, in the private starter repository)`);
  }
});

test("site/ names its source: STARTER-SOURCE.json holds a commit and a date, nothing else", () => {
  const src = JSON.parse(readFileSync(join(SITE, "STARTER-SOURCE.json"), "utf8"));
  assert.deepEqual(Object.keys(src).sort(), ["commit", "date"]);
  assert.match(src.commit, /^[0-9a-f]{40}$/);
});

test("site/ keeps no operator picture account and no private starter file", () => {
  const files = all(SITE);
  for (const bad of ["tools/pictures/operator.private.mjs", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".project-state.md"]) assert.ok(!files.includes(bad), bad);
  assert.ok(!files.some((f) => f.startsWith("_handoff/") || f.startsWith(".github/") || f.startsWith("tools/public-starter/") || f.startsWith("public/admin/")));
});
