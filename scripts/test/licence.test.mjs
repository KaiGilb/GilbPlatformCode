import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { withField, faults } from "../licence.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const SCRIPT = join(ROOT, "scripts", "licence.mjs");
const TEXT = "Licence text\nline two\n";
const FIELD = "SEE LICENSE IN LICENSE";

const run = (cmd, repo) => spawnSync(process.execPath, [SCRIPT, cmd, ...(repo ? ["--repo", repo] : [])], { encoding: "utf8" });
const file = (repo, rel) => join(repo, ...rel.split("/"));

/** A throwaway repo: a top LICENSE and one folder each in units, web-units, web-units-react, apps and web-apps, all right unless a test breaks one. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "licence-"));
  writeFileSync(join(dir, "LICENSE"), TEXT);
  for (const d of ["units/a", "web-units/b", "web-units-react/e", "apps/c", "web-apps/d"]) {
    mkdirSync(file(dir, d), { recursive: true });
    writeFileSync(file(dir, `${d}/LICENSE`), TEXT);
    writeFileSync(file(dir, `${d}/package.json`), `{\n  "name": "${d.replace("/", "-")}",\n  "version": "0.1.0",\n  "license": "${FIELD}",\n  "type": "module"\n}\n`);
  }
  return dir;
}
const clean = (dir) => rmSync(dir, { recursive: true, force: true });

test("L1 a right repository passes", () => {
  const dir = repo();
  try {
    const r = run("check", dir);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(faults(dir), []);
  } finally { clean(dir); }
});

test("L2 a missing LICENSE fails and write repairs it", () => {
  const dir = repo();
  try {
    rmSync(file(dir, "units/a/LICENSE"));
    const r = run("check", dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /units\/a: LICENSE is missing/);
    assert.match(r.stderr, /1 fault\(s\); run: node scripts\/licence\.mjs write/);
    assert.equal(run("write", dir).status, 0);
    assert.equal(readFileSync(file(dir, "units/a/LICENSE"), "utf8"), TEXT);
    assert.equal(run("check", dir).status, 0);
  } finally { clean(dir); }
});

test("L3 a differing LICENSE fails (one byte is enough) and write repairs it", () => {
  const dir = repo();
  try {
    writeFileSync(file(dir, "web-units/b/LICENSE"), TEXT.replace("two", "tWo"));
    const r = run("check", dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /web-units\/b: LICENSE differs/);
    run("write", dir);
    assert.equal(readFileSync(file(dir, "web-units/b/LICENSE"), "utf8"), TEXT);
  } finally { clean(dir); }
});

test("L4 a missing license field fails and write adds it", () => {
  const dir = repo();
  try {
    writeFileSync(file(dir, "apps/c/package.json"), `{\n  "name": "c",\n  "version": "0.1.0"\n}\n`);
    const r = run("check", dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /apps\/c: package\.json has no "license" field/);
    run("write", dir);
    assert.equal(readFileSync(file(dir, "apps/c/package.json"), "utf8"), `{\n  "name": "c",\n  "version": "0.1.0",\n  "license": "${FIELD}"\n}\n`);
    assert.equal(run("check", dir).status, 0);
  } finally { clean(dir); }
});

test("L5 a wrong license field fails and write replaces the value only", () => {
  const dir = repo();
  try {
    const pj = file(dir, "units/a/package.json");
    const before = readFileSync(pj, "utf8");
    writeFileSync(pj, before.replace(FIELD, "MIT"));
    const r = run("check", dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /units\/a: package\.json "license" is "MIT"/);
    run("write", dir);
    assert.equal(readFileSync(pj, "utf8"), before);
  } finally { clean(dir); }
});

test("L6 write is idempotent", () => {
  const dir = repo();
  try {
    rmSync(file(dir, "units/a/LICENSE"));
    writeFileSync(file(dir, "apps/c/package.json"), `{\n  "name": "c",\n  "version": "0.1.0"\n}\n`);
    run("write", dir);
    const snap = ["units/a/LICENSE", "units/a/package.json", "apps/c/package.json", "apps/c/LICENSE"].map((f) => readFileSync(file(dir, f), "utf8"));
    const again = run("write", dir);
    assert.equal(again.status, 0);
    assert.match(again.stdout, /^0 LICENSE file\(s\) written, 0 package\.json file\(s\) changed/);
    assert.deepEqual(["units/a/LICENSE", "units/a/package.json", "apps/c/package.json", "apps/c/LICENSE"].map((f) => readFileSync(file(dir, f), "utf8")), snap);
  } finally { clean(dir); }
});

test("L7 write keeps hand formatting byte for byte apart from the new line", () => {
  const hand = `{\n  "name": "x",\n  "version": "1.2.3",\n  "files": ["a", "b"],\n  "scripts": {   "t": "node t.mjs" },\n  "peerDependencies": {\n    "react": "^19.0.0"\n  }\n}\n`;
  const want = hand.replace(`"version": "1.2.3",\n`, `"version": "1.2.3",\n  "license": "${FIELD}",\n`);
  assert.equal(withField(hand), want);
  const crlf = hand.replace(/\n/g, "\r\n");
  assert.equal(withField(crlf), want.replace(/\n/g, "\r\n"));
  const noFinalNewline = hand.slice(0, -1);
  assert.equal(withField(noFinalNewline), want.slice(0, -1));
  const dir = repo();
  try {
    writeFileSync(file(dir, "units/a/package.json"), hand);
    run("write", dir);
    assert.equal(readFileSync(file(dir, "units/a/package.json"), "utf8"), want);
  } finally { clean(dir); }
});

test("L8 a nested version before the top-level one is not used", () => {
  const text = `{\n  "name": "x",\n  "engines": {\n    "version": "9"\n  },\n  "version": "1.0.0",\n  "type": "module"\n}\n`;
  assert.equal(withField(text), `{\n  "name": "x",\n  "engines": {\n    "version": "9"\n  },\n  "version": "1.0.0",\n  "license": "${FIELD}",\n  "type": "module"\n}\n`);
  // a version when it is the last member: the comma moves, nothing else
  assert.equal(withField(`{\n  "name": "x",\n  "version": "1.0.0"\n}\n`), `{\n  "name": "x",\n  "version": "1.0.0",\n  "license": "${FIELD}"\n}\n`);
  // a nested license is not the top-level one
  assert.equal(JSON.parse(withField(`{\n  "version": "1",\n  "x": {\n    "license": "MIT"\n  }\n}\n`)).license, FIELD);
});

test("L9 a package.json that cannot take the edit is refused and left as it was", () => {
  const dir = repo();
  try {
    const pj = file(dir, "units/a/package.json");
    const odd = `{"name": "x", "version": "1.0.0", "type": "module"}\n`;
    writeFileSync(pj, odd);
    const r = run("write", dir);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /units\/a\/package\.json left as it was/);
    assert.equal(readFileSync(pj, "utf8"), odd);
  } finally { clean(dir); }
});

test("L10 no top LICENSE, an unreadable package.json and an unknown command give exit 2", () => {
  const dir = repo();
  try {
    assert.equal(run("frobnicate", dir).status, 2);
    writeFileSync(file(dir, "units/a/package.json"), "{ not json");
    assert.equal(run("check", dir).status, 2);
    rmSync(join(dir, "LICENSE"));
    const r = run("check", dir);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no LICENSE at the top/);
    assert.equal(run("write", dir).status, 2);
  } finally { clean(dir); }
});

test("L11 a fourth kind of file, such as LICENSE.md, is left alone", () => {
  const dir = repo();
  try {
    writeFileSync(file(dir, "units/a/LICENSE.md"), "MIT of someone else\n");
    writeFileSync(file(dir, "units/a/THIRD-PARTY-NOTICES.md"), "notices\n");
    rmSync(file(dir, "units/a/LICENSE"));
    run("write", dir);
    assert.equal(readFileSync(file(dir, "units/a/LICENSE.md"), "utf8"), "MIT of someone else\n");
    assert.equal(readFileSync(file(dir, "units/a/THIRD-PARTY-NOTICES.md"), "utf8"), "notices\n");
    assert.ok(existsSync(file(dir, "units/a/LICENSE")));
    // a folder without package.json is not checked
    mkdirSync(file(dir, "units/nopkg"));
    assert.equal(run("check", dir).status, 0);
  } finally { clean(dir); }
});

// A new folder without the licence fails CI here.
test("L12 every folder in this repository carries the top LICENSE and the license field", () => {
  const bad = faults(ROOT).map((f) => `${f.dir}: ${f.what}`);
  assert.deepEqual(bad, [], `${bad.length} folder(s) without the licence. Run: node scripts/licence.mjs write`);
});

test("L-web-apps a web-apps folder is checked like the others", () => {
  const dir = repo();
  try {
    writeFileSync(file(dir, "web-apps/d/LICENSE"), TEXT.replace("two", "tWo"));
    const r = run("check", dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /web-apps\/d: LICENSE differs/);
  } finally { clean(dir); }
});

test("L-web-units-react a web-units-react folder with a wrong LICENSE is reported", () => {
  const dir = repo();
  try {
    writeFileSync(file(dir, "web-units-react/e/LICENSE"), TEXT.replace("two", "tWo"));
    const r = run("check", dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /web-units-react\/e: LICENSE differs/);
  } finally { clean(dir); }
});
