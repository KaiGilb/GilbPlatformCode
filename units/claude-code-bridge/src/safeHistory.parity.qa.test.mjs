// @vitest-environment node
// QA R2-4, R2-5, R2-6 (Agent.Tester, 2026-11-30): the same catches as BASE (4ccd2960), the intended answer for the Step 2 patterns, the redaction, the known loss.
// NEW = the built bridge in this tree (../bridge/bridge.mjs). BASE = the committed bridge.mjs of 4ccd2960, read with `git show` into a temp folder (or QA_BASE_BRIDGE=<path to a bridge.mjs>).
// BASE source: live when QA_BASE_BRIDGE is set or 4ccd2960 is reachable (`git cat-file -e`); otherwise (CI: the commit was never pushed, shallow checkout) the answers recorded
// from 4ccd2960 in safeHistory.base4ccd.fixtures.mjs (re-record with safeHistory.recordBase.mjs). The first line logged says which: "BASE: live 4ccd2960" or "BASE: recorded answers".
// BASE has no secret-value and no password content pattern (they are new in Step 2): for those rows the check is NEW against the INTENDED answer, and BASE is printed beside it.
// The declared difference from BASE-like behaviour is the 64-character loss only (D-S2-4).
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as NEW from "../bridge/bridge.mjs";
import { NEAR_MISSES, WIDER13 } from "./safeHistory.fixtures.mjs";
import { CATCH, NOT_CATCH, LOSS, JUST_INSIDE, KNOWN_PEM, KNOWN_PROSE } from "./safeHistory.parityRows.mjs";
import { BASE_ANSWERS } from "./safeHistory.base4ccd.fixtures.mjs";
import { baseKey } from "./safeHistory.baseKey.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function baseReachable() {
  if (process.env.QA_BASE_BRIDGE) return true;
  try {
    execFileSync("git", ["-C", here, "cat-file", "-e", "4ccd2960^{commit}"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
function loadBaseUrl() {
  if (process.env.QA_BASE_BRIDGE) return pathToFileURL(path.resolve(process.env.QA_BASE_BRIDGE)).href;
  const top = execFileSync("git", ["-C", here, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-base-bridge-"));
  const file = path.join(dir, "bridge.mjs");
  fs.writeFileSync(file, execFileSync("git", ["-C", top, "show", "4ccd2960:units/claude-code-bridge/bridge/bridge.mjs"], { maxBuffer: 64 * 1024 * 1024 }));
  return pathToFileURL(file).href;
}
const LIVE = baseReachable();
const BASE = LIVE ? await import(loadBaseUrl()) : null;
const RECORDED = new Map(BASE_ANSWERS.map(([, key, answer]) => [key, answer]));
console.log(LIVE ? "BASE: live 4ccd2960" : "BASE: recorded answers");

const scan = (m, name, text) => m.scanForSecret(name, Buffer.isBuffer(text) ? text : Buffer.from(text));
/** BASE's answer: from the live 4ccd2960 module, else the recorded one (src/safeHistory.base4ccd.fixtures.mjs). A row missing from the record fails loudly. */
const baseScan = (name, text) => {
  if (LIVE) return scan(BASE, name, text);
  const key = baseKey(name, Buffer.isBuffer(text) ? text : Buffer.from(text));
  if (!RECORDED.has(key)) throw new Error(`no recorded BASE answer for ${name} (re-record with safeHistory.recordBase.mjs)`);
  return RECORDED.get(key);
};

const diffs = [];
afterAll(() => {
  console.log(["| row | text | intended | NEW | BASE |", "|---|---|---|---|---|", ...diffs].join("\n"));
});
const short = (s) => (s.length > 48 ? s.slice(0, 45) + "..." : s).replace(/\n/g, "\\n");
const seen = (r) => (r === null ? "null" : r);

describe("R2-4: NEW against BASE and against the intended answer (QA)", () => {
  // Spec: Kai-Zen.EvidenceRules.KnownAnswer - the meter first on a case whose answer is known: a private key header is flagged by BASE and NEW, a plain sentence by neither.
  it("known answer: both heads flag a PEM header and neither flags plain prose", () => {
    const pem = KNOWN_PEM;
    expect(baseScan("k.txt", pem)).not.toBeNull();
    expect(scan(NEW, "k.txt", pem)).not.toBeNull();
    expect(baseScan("k.txt", KNOWN_PROSE)).toBeNull();
    expect(scan(NEW, "k.txt", KNOWN_PROSE)).toBeNull();
  });

  // Spec: S.SecretScan / QA r2 R2-4 - every must-catch input is flagged by NEW; the Step 1 shapes give the same answer as BASE.
  it.each(CATCH)("must catch %s: %s", (id, text, _value, _prefix, step1, file = "x.txt") => {
    const n = scan(NEW, file, text);
    const b = baseScan(file, text);
    diffs.push(`| ${id} | ${short(text)} | catch | ${seen(n)} | ${seen(b)} |`);
    expect(n, `NEW on ${id}`).not.toBeNull();
    if (step1) expect(n === null, "NEW vs BASE caught/not").toBe(b === null);
  });

  // Spec: S.SecretScan / QA r2 R2-4 - every must-not-catch input passes on NEW and on BASE (a flag keeps a whole file out of history).
  it.each(NOT_CATCH)("must not catch %s: %s", (id, text) => {
    const n = scan(NEW, "x.txt", text);
    const b = baseScan("x.txt", text);
    diffs.push(`| ${id} | ${short(text)} | pass | ${seen(n)} | ${seen(b)} |`);
    expect(n, `NEW on ${id}`).toBeNull();
    expect(b, `BASE on ${id}`).toBeNull();
  });

  // Spec: S.SecretScan - all fixtures: the wider set (the tester's 13 reconstructed) and the near-misses; "miss" rows are the Step 2 gaps (BASE lets them through, NEW must flag them).
  it.each(WIDER13.map((r) => [r[0], r[1], r]))("fixture %s (%s): NEW flags it; BASE equal unless a Step 2 gap", (id, _file, r) => {
    const [, file, content, , known] = r;
    const n = scan(NEW, file, content);
    const b = baseScan(file, content);
    diffs.push(`| ${id} | ${file} | catch | ${seen(n)} | ${seen(b)} |`);
    expect(n, `NEW on ${id}`).not.toBeNull();
    if (known === "miss") expect(b, `BASE on ${id} (a Step 2 gap)`).toBeNull();
    else expect(b, `BASE on ${id}`).not.toBeNull();
  });
  it.each(NEAR_MISSES)("near-miss %s: NEW and BASE both pass it", (name, text) => {
    const n = scan(NEW, "x.txt", text);
    const b = baseScan("x.txt", text);
    diffs.push(`| nm | ${short(name)} | pass | ${seen(n)} | ${seen(b)} |`);
    expect(n).toBeNull();
    expect(b).toBeNull();
  });
});

describe("R2-5: redactSecrets on every R2-4 catch (QA)", () => {
  const fourChar = (v) => Array.from({ length: v.length - 3 }, (_, i) => v.slice(i, i + 4));
  // Spec: Kai-Zen.EvidenceRules.KnownAnswer - the meter on a known answer: a bare AKIA key inside prose goes, the prose stays.
  it("known answer: an AWS access key in prose is replaced and the prose stays", () => {
    const akia = "AKIA" + "ABCDEFGHIJKLMNOP";
    expect(NEW.redactSecrets(`key ${akia} here`)).toBe("key [redacted] here");
  });
  // Spec: S.SecretScan / QA r2 R2-5 - no 4-character piece of the value is left, the name before the keyword stays, a second pass changes nothing.
  it.each(CATCH)("%s: value gone, name prefix stays, idempotent", (id, text, value, prefix) => {
    const out = NEW.redactSecrets(text);
    for (const piece of fourChar(value)) expect(out.includes(piece), `${id}: piece "${piece}" left in "${out}"`).toBe(false);
    expect(out.startsWith(prefix), `${id}: prefix "${prefix}" in "${out}"`).toBe(true);
    expect(out).toContain("[redacted]");
    expect(NEW.redactSecrets(out)).toBe(out);
    expect(scan(NEW, "x.txt", out), `${id}: the redacted text still flags`).toBeNull();
  });
  // Spec: S.SecretScan / QA r2 R2-5 - a placeholder or reference is byte-identical after redaction.
  it.each(NOT_CATCH)("%s: placeholder unchanged", (_id, text) => {
    expect(NEW.redactSecrets(text)).toBe(text);
  });
  it.each(NEAR_MISSES)("near-miss %s unchanged", (_n, text) => {
    expect(NEW.redactSecrets(text)).toBe(text);
  });
  // Spec: S.SecretScan / QA r2 R2-5 - the same text flagged by scanForSecret is the text redactSecrets changes (one scanner, not two), on every R2-4 catch row and fixture.
  it.each(CATCH)("%s: flagged by the scan implies changed by redactSecrets", (_id, text, _value, _prefix, _step1, file = "x.txt") => {
    const flagged = scan(NEW, file, text) !== null;
    expect(NEW.redactSecrets(text) !== text).toBe(flagged);
  });
});

describe("R2-6: the known loss, D-S2-4 (QA)", () => {
  // Spec: D-S2-4 - known loss: a bare, unquoted value whose first digit comes after 64 characters is NOT caught (QA r2 R2-6). BASE has no such pattern, so it misses it too.
  it("known loss, D-S2-4: a bare value with its first digit after 65 characters is NOT caught", () => {
    expect(scan(NEW, "x.txt", LOSS)).toBeNull();
    expect(baseScan("x.txt", LOSS)).toBeNull();
    diffs.push(`| loss | JWT_SECRET= + 65 a + 1 | (intended catch, declared loss) | ${seen(scan(NEW, "x.txt", LOSS))} | ${seen(baseScan("x.txt", LOSS))} |`);
  });
  // Spec: D-S2-4 - the edge: a digit as the 65th character is still caught, so the loss starts exactly after 64 non-digit characters.
  it("known loss, D-S2-4: the same value with its first digit after 64 characters IS caught", () => {
    expect(scan(NEW, "x.txt", JUST_INSIDE)).not.toBeNull();
  });
  // Spec: D-S2-4 - a quoted value has no such limit (the pattern comment says so).
  it("known loss, D-S2-4: a quoted value of 65 letters and a digit is still caught", () => {
    expect(scan(NEW, "x.txt", `JWT_SECRET="${"a".repeat(65)}1"`)).not.toBeNull();
  });
});
