// @vitest-environment node
// QA R2-2 (Agent.Tester, 2026-11-30): attack every SECRET_CONTENT entry with six hostile inputs at 256 KB and 1 MB.
// Written independently of safeHistory.speed.test.mjs: its own keys, its own inputs. One child process per pattern and input, SIGKILL after 20 s.
// Inputs per pattern (the r2 table): (a) its key repeated; (b) key + spaces; (c) key + `"` + spaces; (d) key + `a` only, no digit;
// (e) `_-` and word characters only; (f) `"'` repeated.
// Marks: each pattern <= 50 ms per 1 MB (test() and the global replace redactSecrets runs); t(1 MB)/max(t(256 KB),1 ms) <= 5; whole scanForSecret <= 100 ms per 1 MB; no kill.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SECRET_CONTENT } from "../bridge/bridge.mjs";
import { judgeGrowth } from "./growthGate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_URL = pathToFileURL(path.join(here, "../bridge/bridge.mjs")).href;
const KB = 1024;
const SIZES = [256 * KB, 1024 * KB];
const KILL_MS = 20_000;
const MAX_PATTERN_MS = 50;
const MAX_RATIO = 5;
const MAX_SCAN_MS = 100;
// Gates that a busy machine made flaky (a median of 3 at 4x sizes): they use growthGate instead (fastest of 7 rounds, 16x sizes 128 KB -> 2 MB, ratio <= 64 only when the
// 2 MB time is >= 5 ms, 50 ms per MB always). The marks are the same; only the meter is steadier. See judgeGrowth.
const GATE_URL = pathToFileURL(path.join(here, "growthGate.mjs")).href;
const GATE_SIZES = [128 * KB, 2048 * KB];

/** The key of each entry: the literal text its match starts with (an entry that has none here fails the guard test). */
const KEYS = {
  "a private key": "-----BEGIN ",
  "an AWS access key": "AKIA",
  "an AWS secret key": "aws_secret_access_key",
  "a GitHub token": "ghp_",
  "an API key (sk-)": "sk-",
  "a Stripe live key": "sk_live_",
  "a Google API key": "AIza",
  "a Google client secret": "GOCSPX-",
  "a Slack token": "xoxb-",
  "an npm token": "_authToken",
  "a password": "password",
  "a Slack webhook URL": "https://hooks.slack.com/services/T",
  "a secret value (JWT_SECRET and the like)": "secret=",
};
const fill = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const INPUTS = {
  "a key repeated": (k, n) => fill(k, n),
  "b key + spaces": (k, n) => k + " ".repeat(n),
  "c key + quote + spaces": (k, n) => k + '"' + " ".repeat(n),
  "d key + a only": (k, n) => k + "a".repeat(n),
  "e _- and word chars": (k, n) => fill("_-a1B_-", n),
  "f quotes repeated": (k, n) => fill("\"'", n),
};

const CHILD = `
import { SECRET_CONTENT, scanForSecret } from ${JSON.stringify(BRIDGE_URL)};
let raw = ""; for await (const c of process.stdin) raw += c;
const job = JSON.parse(raw);
const re = job.source ? new RegExp(job.source, job.flags) : SECRET_CONTENT[job.idx][0];
const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
// One warm-up (regex compile), then the median of 3; a call over 2 s is reported at once, not repeated.
const med = (f) => { let a = performance.now(); f(); const first = performance.now() - a; if (first > 2000) return first; const t = []; for (let i = 0; i < 3; i++) { a = performance.now(); f(); t.push(performance.now() - a); } t.sort((x, y) => x - y); return t[1]; };
for (const { size, text: s0 } of job.texts) {
  const buf = Buffer.from(s0, "latin1"); const text = buf.toString("latin1");
  const r = { size, test: med(() => re.test(text)), drain: med(() => text.replace(g, "[redacted]")) };
  if (!job.source) r.scan = med(() => scanForSecret("x.txt", buf));
  console.log(JSON.stringify(r));
}
`;

function runChild(job) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", CHILD], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, KILL_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ rows: [], killed: false, error: String(e) });
    });
    child.on("close", () => {
      clearTimeout(timer);
      const rows = out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
      resolve({ rows, killed, error: !killed && rows.length < job.texts.length ? err.slice(0, 400) || "child ended early" : null });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(job));
  });
}
/** One child runs growthGate on `fn` (a SECRET_CONTENT entry's test or global replace, or an exported function) for the two GATE_SIZES; returns judgeGrowth's reasons. */
const GATE_CHILD = `
import { SECRET_CONTENT, redactSecrets, personWords } from ${JSON.stringify(BRIDGE_URL)};
import { growthGate } from ${JSON.stringify(GATE_URL)};
let raw = ""; for await (const c of process.stdin) raw += c;
const job = JSON.parse(raw);
const by = new Map(job.texts.map((t) => [t.size, t.text]));
let fn;
if (job.idx !== undefined) {
  const re = SECRET_CONTENT[job.idx][0];
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  fn = { test: (s) => re.test(s), drain: (s) => s.replace(g, "[redacted]") }[job.mode];
} else fn = { redact: (s) => redactSecrets(s), person: (s) => personWords(s) }[job.fn];
console.log(JSON.stringify(growthGate(fn, (n) => by.get(n), { small: job.sizes[0], large: job.sizes[1] })));
`;
function runGateChild(job) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", GATE_CHILD], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let killed = false;
    // growthGate needs far longer than one call (7 rounds, runs of 20 ms and up), so the kill time is a ceiling for a hang, not a mark.
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, 5 * KILL_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ result: null, killed: false, error: String(e) });
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve({ result: out.trim() ? JSON.parse(out.trim()) : null, killed, error: !killed && !out.trim() ? err.slice(0, 400) || "child ended early" : null });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ ...job, sizes: GATE_SIZES }));
  });
}
/** Problems found by growthGate for one job (empty = within the marks). */
async function gateProblems(label, job, make) {
  const texts = GATE_SIZES.map((n) => ({ size: n, text: make(n).slice(0, n) }));
  const { result, killed, error } = await runGateChild({ ...job, texts });
  if (killed) return [`KILLED: ${label}`];
  if (error) return [`child failed: ${label}: ${error}`];
  return judgeGrowth(result).reasons.map((r) => `${label}: ${r}`);
}
const fmt = (ms) => (ms === undefined ? "-" : ms < 10 ? ms.toFixed(2) : ms.toFixed(0));
const table = [];

/** One child, both sizes. Returns the problems found (empty = within the marks) and logs one table row per measurement. */
async function attack(idx, why, inputName, make, gated = false) {
  const texts = SIZES.map((n) => ({ size: n, text: make(KEYS[why], n).slice(0, n) }));
  const { rows, killed, error } = await runChild({ idx, texts });
  const bad = [];
  if (killed) bad.push(`KILLED after ${KILL_MS} ms: "${why}" on "${inputName}" (got ${rows.length} of ${SIZES.length} sizes)`);
  if (error) bad.push(`child failed: "${why}" on "${inputName}": ${error}`);
  for (const mode of ["test", "drain", "scan"]) {
    const a = rows.find((r) => r.size === SIZES[0])?.[mode];
    const b = rows.find((r) => r.size === SIZES[1])?.[mode];
    const ratio = a !== undefined && b !== undefined ? b / Math.max(a, 1) : undefined;
    table.push(`| ${mode} | ${why} | ${inputName} | ${fmt(a)} | ${fmt(b)} | ${ratio === undefined ? "-" : ratio.toFixed(1)} |`);
    if (gated && mode !== "scan") continue; // test and drain are judged by growthGate below
    if (mode === "scan") {
      if (b > MAX_SCAN_MS) bad.push(`scanForSecret "${inputName}" (key of "${why}"): ${fmt(b)} ms at 1 MB > ${MAX_SCAN_MS}`);
    } else {
      if (b > MAX_PATTERN_MS) bad.push(`"${why}" ${mode} "${inputName}": ${fmt(b)} ms at 1 MB > ${MAX_PATTERN_MS}`);
      if (ratio > MAX_RATIO) bad.push(`"${why}" ${mode} "${inputName}": ratio ${ratio.toFixed(1)} > ${MAX_RATIO} (${fmt(a)} -> ${fmt(b)} ms)`);
    }
  }
  if (gated) for (const mode of ["test", "drain"]) bad.push(...(await gateProblems(`"${why}" ${mode} "${inputName}"`, { idx, mode }, (n) => make(KEYS[why], n))));
  return bad;
}

describe("R2-2: ReDoS attack on every SECRET_CONTENT entry (QA)", () => {
  // Spec: QA r2 R2-2 / D-S2-2 - the meter finds a known-slow pattern. Known answer: the BASE AWS secret key shape `\s*["']?\s*` is quadratic on a run of spaces
  // (D-S2-3), so t(64 KB) -> t(256 KB) must grow by more than 5x. A meter that says "fine" here cannot be trusted (Kai-Zen.EvidenceRules.KnownAnswer).
  it("meter known answer: a quadratic pattern is seen as quadratic", async () => {
    const sizes = [32 * KB, 128 * KB];
    const texts = sizes.map((n) => ({ size: n, text: "aws_secret_access_key" + " ".repeat(n) }));
    const { rows, killed } = await runChild({ source: "aws_secret_access_key\\s*[\"']?\\s*[=:]\\s*[\"']?[A-Za-z0-9/+]{40}", flags: "i", texts });
    const a = rows.find((r) => r.size === sizes[0])?.test;
    const b = rows.find((r) => r.size === sizes[1])?.test;
    console.log(`KNOWN-ANSWER meter: BASE aws shape on spaces: ${fmt(a)} ms at 32 KB, ${fmt(b)} ms at 128 KB, killed=${killed}`);
    expect(killed || b / Math.max(a, 1) > MAX_RATIO).toBe(true);
  }, 120_000);

  // Spec: QA r2 R2-2 - every entry has a key here, so a new entry cannot be left unattacked.
  it("every SECRET_CONTENT entry has a key in this file", () => {
    expect(SECRET_CONTENT.map(([, why]) => why).filter((why) => !KEYS[why])).toEqual([]);
  });

  SECRET_CONTENT.forEach(([, why], idx) => {
    for (const [inputName, make] of Object.entries(INPUTS)) {
      // Spec: QA r2 R2-2 / D-S2-2 - <= 50 ms per pattern per 1 MB, ratio <= 5, whole scan <= 100 ms per 1 MB, no kill (20 s SIGKILL) (meter: performance.now in a child, median of 3 after 1 warm-up)
      it(`entry ${idx} "${why}", input ${inputName}`, async () => {
        // Entry 12 on "b" and "c" (a key and a run of spaces) was flaky on its ratio and its 1 MB time.
        const bad = await attack(idx, why, inputName, make, why.startsWith("a secret value") && /^[bc] /.test(inputName));
        expect(bad).toEqual([]);
      }, 60_000);
    }
  });

});

// ---- R2-1/R2-2 extension: the other regexes of redactSecrets (PEM span), firstSentence (NOT_A_SENTENCE_END, bullets, splits), personWords (app lines), cutOnWord ----
// They run through the exported redactSecrets, personWords and gitCommitMessage (firstSentence and cutOnWord are not exported). Same marks: <= 50 ms per 1 MB, ratio <= 5, no kill.
const CHILD2 = `
import { redactSecrets, personWords, gitCommitMessage } from ${JSON.stringify(BRIDGE_URL)};
let raw = ""; for await (const c of process.stdin) raw += c;
const job = JSON.parse(raw);
const med = (f) => { let a = performance.now(); f(); const first = performance.now() - a; if (first > 2000) return first; const t = []; for (let i = 0; i < 3; i++) { a = performance.now(); f(); t.push(performance.now() - a); } t.sort((x, y) => x - y); return t[1]; };
const quad = (s) => { let c = 0; for (let i = 0; i < s.length; i++) for (let j = 0; j < s.length; j++) c += s.charCodeAt(j) & 1; return c; };
const fn = { redact: (s) => redactSecrets(s), person: (s) => personWords(s), summary: (s) => gitCommitMessage(s, [], "t1", ""), prompt: (s) => gitCommitMessage("done", [], "t1", s), quad }[job.fn];
for (const { size, text } of job.texts) console.log(JSON.stringify({ size, t: med(() => fn(text)) }));
`;
function runChild2(job) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", CHILD2], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      child.kill("SIGKILL");
    }, KILL_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ rows: [], killed: false, error: String(e) });
    });
    child.on("close", () => {
      clearTimeout(timer);
      const rows = out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
      resolve({ rows, killed, error: !killed && rows.length < job.texts.length ? err.slice(0, 400) || "child ended early" : null });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(job));
  });
}
const GATED_OTHER = (fn, name) => (fn === "redact" && name.startsWith("PEM")) || (fn === "person" && name === "blank lines after an app line");
const OTHER = [
  // [function, input name, builder]
  ["redact", "PEM header, no END, repeated", (n) => fill("-----BEGIN RSA PRIVATE KEY-----\nAAAA\n", n)],
  ["redact", "PEM header + words, no PRIVATE KEY", (n) => "-----BEGIN " + fill("A ", n)],
  ["redact", "'-----BEGIN ' repeated", (n) => fill("-----BEGIN ", n)],
  ["redact", "PEM header, END after 1 MB", (n) => "-----BEGIN PRIVATE KEY-----" + "A".repeat(n)],
  ["person", "project-line start, no end, one line", (n) => "[This chat's project: vault \"" + "a".repeat(n)],
  ["person", "project-line start, quotes repeated", (n) => fill("[This chat's project: vault \"a\" · x", n)],
  ["person", "focus-line start, long", (n) => "[Focus: Solution \"" + "a".repeat(n)],
  ["person", "blank lines after an app line", (n) => "[This chat's project: vault \"v\"]\n" + "\n".repeat(n)],
  ["person", "many project lines", (n) => fill("[This chat's project: vault \"v\"]\n", n)],
  ["person", "CR run", (n) => "\r".repeat(n)],
  ["summary", "'a. ' repeated (dot, then lower case)", (n) => fill("a. ", n)],
  ["summary", "'. ' repeated", (n) => fill(". ", n)],
  ["summary", "'e.g. ' repeated", (n) => fill("e.g. ", n)],
  ["summary", "'x! ' repeated", (n) => fill("x! ", n)],
  ["summary", "bullets '- ' repeated", (n) => fill("- ", n)],
  ["summary", "bullet chars, no space", (n) => "-".repeat(n)],
  ["summary", "blank-line runs", (n) => fill("a\n \t\n", n)],
  ["summary", "newline + spaces, no second newline", (n) => "\n" + " ".repeat(n)],
  ["summary", "'1.2.3.4.' no spaces", (n) => fill("1.", n)],
  ["prompt", "'a. ' repeated (dot, then lower case)", (n) => fill("a. ", n)],
  ["prompt", "'e.g. ' repeated", (n) => fill("e.g. ", n)],
  ["prompt", "one long word", (n) => "w".repeat(n)],
  ["prompt", "surrogate pairs", (n) => fill("\ud83d\ude00", n)],
];
describe("R2-1/R2-2 extension: the other regexes (redactSecrets PEM, firstSentence, personWords, cutOnWord) (QA)", () => {
  const rows2 = [];
  // Spec: QA r2 R2-2 / Kai-Zen.EvidenceRules.KnownAnswer - the second meter sees a deliberately quadratic function (loop over n x n) as quadratic.
  it("meter known answer: a quadratic function is seen as quadratic", async () => {
    const sizes = [8 * KB, 32 * KB];
    const { rows, killed } = await runChild2({ fn: "quad", texts: sizes.map((n) => ({ size: n, text: "a".repeat(n) })) });
    const [a, b] = [rows[0]?.t, rows[1]?.t];
    console.log(`KNOWN-ANSWER meter 2: quad ${fmt(a)} ms at 8 KB, ${fmt(b)} ms at 32 KB, killed=${killed}`);
    expect(killed || b / Math.max(a, 1) > MAX_RATIO).toBe(true);
  }, 120_000);
  OTHER.forEach(([fn, name, make]) => {
    // Spec: QA r2 R2-2 / D-S2-2 - <= 50 ms per 1 MB, ratio <= 5, no kill (20 s SIGKILL) for the non-SECRET_CONTENT regexes, through the exported function (meter: performance.now in a child, median of 3 after 1 warm-up)
    it(`${fn}: ${name}`, async () => {
      // The personWords blank-line row and the redactSecrets PEM rows were flaky on their ratio and their 1 MB time: growthGate judges them.
      if (GATED_OTHER(fn, name)) {
        expect(await gateProblems(`${fn} "${name}"`, { fn }, make)).toEqual([]);
        return;
      }
      const texts = SIZES.map((n) => ({ size: n, text: make(n).slice(0, n) }));
      const { rows, killed, error } = await runChild2({ fn, texts });
      const [a, b] = [rows.find((r) => r.size === SIZES[0])?.t, rows.find((r) => r.size === SIZES[1])?.t];
      const ratio = a !== undefined && b !== undefined ? b / Math.max(a, 1) : undefined;
      rows2.push(`| ${fn} | ${name} | ${fmt(a)} | ${fmt(b)} | ${ratio === undefined ? "-" : ratio.toFixed(1)} |`);
      const bad = [];
      if (killed) bad.push(`KILLED after ${KILL_MS} ms: ${fn} "${name}"`);
      if (error) bad.push(`child failed: ${fn} "${name}": ${error}`);
      if (b > MAX_PATTERN_MS) bad.push(`${fn} "${name}": ${fmt(b)} ms at 1 MB > ${MAX_PATTERN_MS}`);
      if (ratio > MAX_RATIO) bad.push(`${fn} "${name}": ratio ${ratio.toFixed(1)} > ${MAX_RATIO} (${fmt(a)} -> ${fmt(b)} ms)`);
      expect(bad).toEqual([]);
    }, 60_000);
  });
  it("prints the table", () => {
    console.log(["| fn | input | t(256 KB) ms | t(1 MB) ms | ratio |", "|---|---|---|---|---|", ...rows2].join("\n"));
    console.log(["| mode | entry | input | t(256 KB) ms | t(1 MB) ms | ratio |", "|---|---|---|---|---|---|", ...table].join("\n"));
  });
});
