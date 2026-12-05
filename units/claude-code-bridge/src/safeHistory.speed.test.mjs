// @vitest-environment node
// D-S2-2: the secret scan must stay linear. Round 1 found one pattern (`[\w-]*` before a keyword) that took ~17 min on a
// 1 MB file of one letter, and it blocks the event loop, so every chat on the bridge stalls.
// Every SECRET_CONTENT entry is timed on the BUILT bridge (../bridge/bridge.mjs) against hostile inputs at 128 KB and 2 MB (D-S3-5; the whole scan stays at 1 MB, the largest file it reads).
// The growth check uses growthGate (./growthGate.mjs): runs of at least 20 ms, the fastest of 7 interleaved rounds, so machine load cannot fake a growth.
// The ratio counts only when the 2 MB time is at least 5 ms (the floor, see growthGate.mjs).
//
// Two modes (Agent.Coder ruling 2026-12-05; the flag is SAFEHISTORY_STRICT_SPEED=1, NOT process.env.CI):
//   GUARD mode (the default, every run, on a Mac and in CI): per secret pattern and per timed function, (a) the growth gate (fastest of 7, sizes 16x apart,
//     fail if the ratio is above 64 when the 2 MB time is at least 5 ms), (b) an absolute cap of 1000 ms per MB (1 s per MB), (c) an explicit vitest timeout of 30 000 ms.
//     The whole scanForSecret (1 MB) has the same cap of 1000 ms; redactSecrets on 20 000 characters has a cap of 1000 ms per call (1 s per MB would be 19 ms for 20 KB, which is noise, not signal).
//   STRICT mode (SAFEHISTORY_STRICT_SPEED=1, run by hand on a quiet machine): additionally the 50 ms per MB pattern mark, scan <= 100 ms and redact <= 100 ms. These are separate
//     tests with it.skipIf(!STRICT), so in guard mode they show as skipped, never as passed. Their marks are unchanged.
// Why these numbers: the D-S2-2 bug took about 1000 s per MB; a normal pattern takes about 2 ms per MB; the worst value seen on a loaded Mac (load 9 to 14) was 52.5 ms per MB.
// A cap of 1000 ms per MB sits about 20x above the loaded worst case and 1 000 000x below the bug, so load cannot trip it and a catastrophic pattern cannot hide.
// Each measurement runs in its own child process with a hard kill, so a slow pattern fails the test and never hangs it.
// No Math.random: the inputs are the same on every run.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SECRET_CONTENT } from "../bridge/bridge.mjs";
import { growthGate, judgeGrowth } from "./growthGate.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_URL = pathToFileURL(path.join(here, "../bridge/bridge.mjs")).href;
const GATE_URL = pathToFileURL(path.join(here, "growthGate.mjs")).href;
const KB = 1024;
const MB = 1024 * KB;
const SIZES = [128 * KB, 2 * MB];
/** One scanForSecret input is at most GIT_SCAN_MAX_BYTES (1 MiB); R8 writes files of 0.99 MB. */
const REDACT_CHARS = 20_000;
/** The hard stop for one child. A timeout is a FAIL. */
const CHILD_TIMEOUT_MS = 20_000;
/** Strict mode: the 50 ms per MB marks and the scan/redact marks of 100 ms count too. Off by default (guard mode). Not tied to CI. */
const STRICT = process.env.SAFEHISTORY_STRICT_SPEED === "1";
/** Guard mode: the absolute cap, 1 s per MB (D-S2-2 was ~1000 s per MB; normal ~2 ms per MB; loaded worst 52.5 ms per MB). */
const GUARD_MS_PER_MB = 1000;
/** Guard mode: the vitest timeout of each timed test. */
const GUARD_TIMEOUT_MS = 30_000;

// Pass marks. Estimates from P.Turn.NoDelay Tolerable 2 s (assumption A4 of the round-1 report), not measured user needs.
// 50 ms per 1 MB, kept as a rate: at the 2 MB size a pattern may take 100 ms.
const MAX_PATTERN_MS_PER_MB = 50;
const MAX_PATTERN_MS = MAX_PATTERN_MS_PER_MB * (SIZES[1] / MB);
// D-S3-5: the growth limit is (large / small) ^ 1.5 = 16 ^ 1.5 = 64 for the 16x step. A linear pattern grows about 16x, so noise has about 4x room;
// a quadratic pattern grows about 256x and fails by 4x. The old limit (11 for an 8x step, from a 1 ms floor) was noise, not signal.
// The ratio applies only when the 2 MB time is at least FLOOR_MS (judgeGrowth); below it the ratio measures the CPU cache.
const FLOOR_MS = 5;
const MAX_GROWTH = (SIZES[1] / SIZES[0]) ** 1.5;
// Rounds of the single-size meters (scan, redact), each after 1 warm-up. The growth check has its own, inside growthGate.
const ROUNDS = 5;
const MAX_SCAN_MS = 100;
const MAX_REDACT_MS = 100;
const GUARD_SCAN_MS = GUARD_MS_PER_MB; // the scan input is 1 MB
const GUARD_REDACT_MS = GUARD_MS_PER_MB; // per call on REDACT_CHARS characters (see the header)

// ---- inputs: built the same way on every run ----

/** mulberry32: a small seeded generator, so "random" base64 is identical on every run. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const fill = (unit, n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);

function ownSource(n) {
  const files = fs.readdirSync(here).filter((f) => /\.(?:ts|mjs)$/.test(f) && f !== path.basename(fileURLToPath(import.meta.url))).sort();
  const text = files.map((f) => fs.readFileSync(path.join(here, f), "latin1")).join("\n");
  return fill(text, n);
}

/** The generic inputs, for every entry. */
const GENERIC = {
  "letter run (R8)": (n) => "00000001" + "a".repeat(n - 8),
  "random base64, one line": (n) => {
    const rnd = seeded(20261130);
    let s = "";
    while (s.length < n) s += B64[Math.floor(rnd() * 64)];
    return s;
  },
  "secret_ repeated": (n) => fill("secret_", n),
  "secret= repeated": (n) => fill("secret=", n),
  "own source files": ownSource,
};

/**
 * Each entry's own start, repeated and never finished (a header with no END, a key with no closing quote), and its start followed by one long run
 * of what the pattern's following part can match (spaces, letters). Keyed by the entry's reason text so that a NEW entry without hostile inputs
 * fails loudly (see the guard test) instead of being timed only on the generic inputs.
 */
const HOSTILE = {
  "a private key": [
    ["'-----BEGIN ' repeated", (n) => fill("-----BEGIN ", n)],
    ["'-----BEGIN ' then many words", (n) => "-----BEGIN " + fill("A ", n)],
    ["key header with no END, repeated", (n) => fill("-----BEGIN RSA PRIVATE KEY-----\nAAAA\n", n)],
  ],
  "an AWS access key": [["'AKIA' repeated, short", (n) => fill("AKIA", n)], ["15-char tail, repeated", (n) => fill("AKIA" + "A".repeat(15) + "-", n)]],
  "an AWS secret key": [
    ["start repeated", (n) => fill("aws_secret_access_key", n)],
    ["start then spaces", (n) => "aws_secret_access_key" + " ".repeat(n)],
    ["start= then letters", (n) => "aws_secret_access_key=" + "a".repeat(n)],
  ],
  "a GitHub token": [["'ghp_' repeated", (n) => fill("ghp_", n)], ["19-char tail, repeated", (n) => fill("ghp_" + "a".repeat(19) + "-", n)], ["'github_pat_' repeated", (n) => fill("github_pat_", n)]],
  "an API key (sk-)": [["'sk-' repeated", (n) => fill("sk-", n)], ["19-char tail, repeated", (n) => fill("sk-" + "a".repeat(19) + " ", n)]],
  "a Stripe live key": [["'sk_live_' repeated", (n) => fill("sk_live_", n)], ["19-char tail, repeated", (n) => fill("sk_live_" + "a".repeat(19) + "-", n)]],
  "a Google API key": [["'AIza' repeated", (n) => fill("AIza", n)], ["34-char tail, repeated", (n) => fill("AIza" + "a".repeat(34) + " ", n)]],
  "a Google client secret": [["'GOCSPX-' repeated", (n) => fill("GOCSPX-", n)], ["19-char tail, repeated", (n) => fill("GOCSPX-" + "a".repeat(19) + " ", n)]],
  "a Slack token": [["'xoxb-' repeated", (n) => fill("xoxb-", n)], ["9-char tail, repeated", (n) => fill("xoxb-" + "a".repeat(9) + " ", n)]],
  "an npm token": [
    ["'_authToken' repeated", (n) => fill("_authToken", n)],
    ["_authToken then spaces", (n) => "_authToken" + " ".repeat(n)],
    ["_authToken= then spaces", (n) => "_authToken=" + " ".repeat(n)],
    ["'npm_' + 37 letters, repeated", (n) => fill("npm_" + "a".repeat(37) + " ", n)],
  ],
  "a password": [
    // D-S3-2 and D-S3-3 are entries with the same reason "a password", so these inputs are tried on each of them (the regex alone, then the whole scan).
    ["2 MB of 'A'", (n) => "A".repeat(n)],
    ["'A_PASSWORD' repeated, no newline", (n) => fill("A_PASSWORD", n)],
    ["'DB_PASSWORD=' then letters", (n) => "DB_PASSWORD=" + "a".repeat(n)],
    ["'x.password: ' then letters (a .yml file)", (n) => "x.password: " + "a".repeat(n), "x.yml"],
    ["2 MB of '.'", (n) => ".".repeat(n)],
    ["'password' repeated", (n) => fill("password", n)],
    ["password=\" then letters, no closing quote", (n) => 'password="' + "a".repeat(n)],
    ["password then spaces", (n) => "password" + " ".repeat(n)],
    ["password=\" repeated, never closed", (n) => fill('password=" ', n)],
  ],
  "a Slack webhook URL": [
    ["start repeated", (n) => fill("https://hooks.slack.com/services/T", n)],
    ["start then capitals", (n) => "https://hooks.slack.com/services/T" + "A".repeat(n)],
  ],
  "a secret value (JWT_SECRET and the like)": [
    ["'secret=' then letters, no digit", (n) => "secret=" + "a".repeat(n)],
    ["secret=\" then letters, no closing quote", (n) => 'secret="' + "a".repeat(n)],
    ["secret=\" repeated, never closed", (n) => fill('secret=" ', n)],
    ["secret then spaces", (n) => "secret" + " ".repeat(n)],
    ["secret= then spaces", (n) => "secret=" + " ".repeat(n)],
    ["api_key= repeated", (n) => fill("api_key=", n)],
    ["a long name run before the keyword", (n) => "A".repeat(n) + "secret=1"],
    ["'CLIENT_SECRET=\"' then spaces", (n) => 'CLIENT_SECRET="' + " ".repeat(n)],
  ],
};

const inputsFor = (why) => ({ ...GENERIC, ...Object.fromEntries((HOSTILE[why] ?? []).map(([name, f]) => [name, f])) });
const cache = new Map();
const build = (name, f, n) => {
  const key = `${name}|${n}`;
  if (!cache.has(key)) {
    // A builder may overshoot by its start text; the cut keeps every input exactly n characters.
    const s = f(n).slice(0, n);
    if (s.length !== n) throw new Error(`input "${name}" is ${s.length} characters, wanted ${n}`);
    cache.set(key, s);
  }
  return cache.get(key);
};

// ---- the meter: one child per entry and input, killed at CHILD_TIMEOUT_MS ----

const CHILD = `
import { SECRET_CONTENT, scanForSecret, redactSecrets } from ${JSON.stringify(BRIDGE_URL)};
import { growthGate } from ${JSON.stringify(GATE_URL)};
let raw = ""; for await (const c of process.stdin) raw += c;
const job = JSON.parse(raw);
// scan and redact (one size each): one warm-up, then ROUNDS rounds; the result is the fastest round. The pattern kind uses growthGate.
const ROUNDS = ${ROUNDS};
const fastest = (items, f) => { for (const t of items) f(t); const best = items.map(() => Infinity); for (let r = 0; r < ROUNDS; r++) items.forEach((t, i) => { const a = performance.now(); f(t); best[i] = Math.min(best[i], performance.now() - a); }); return best; };
// The same string shape scanForSecret reads: a latin1 decode of a Buffer.
const bufs = job.texts.map(({ text }) => Buffer.from(text, "latin1"));
const texts = bufs.map((b) => b.toString("latin1"));
let res;
if (job.kind === "pattern") {
  const re = SECRET_CONTENT[job.idx][0];
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"); // as redactSecrets runs it
  const bySize = (n) => texts[job.texts.findIndex(({ size }) => size === n)];
  const gate = (f) => growthGate(f, bySize, { small: job.small, large: job.large });
  console.log(JSON.stringify({ mode: "test", ...gate((x) => re.test(x)) })); // printed at once, so a kill during the second gate keeps this row
  console.log(JSON.stringify({ mode: "drain", ...gate((x) => x.replace(g, "[redacted]")) }));
} else if (job.kind === "scan") {
  const t = fastest(bufs, (b) => scanForSecret(job.file ?? "x.txt", b));
  res = (i) => ({ scan: t[i] });
} else {
  const t = fastest(texts, (x) => redactSecrets(x));
  res = (i) => ({ redact: t[i] });
}
if (job.kind !== "pattern") job.texts.forEach(({ size }, i) => console.log(JSON.stringify({ size, ...res(i) })));
`;

// Decision: at most 3 children at a time. The growth gates take about 0.5 s each and there are about 270 of them; one after the other they would not fit the
// time budget of this file. Three is a small share of the cores, and the fastest-of-7 rounds absorb the extra load.
const MAX_CHILDREN = 3;
let running = 0;
const waiting = [];
/** Lower priority runs first (the entry index), so entry 0 finishes early and no test waits for the whole queue (each guard test has 30 s). */
const slot = async (prio) => {
  if (running >= MAX_CHILDREN) await new Promise((go) => {
    let i = waiting.length;
    while (i > 0 && waiting[i - 1].prio > prio) i--;
    waiting.splice(i, 0, { go, prio });
  });
  running++;
};
const release = () => {
  running--;
  waiting.shift()?.go();
};

/** Runs one job; resolves with the lines the child printed before it ended or was killed. */
async function runChild(job, prio = 1000) {
  await slot(prio);
  try {
    return await spawnChild(job);
  } finally {
    release();
  }
}

function spawnChild(job) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", CHILD], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, CHILD_TIMEOUT_MS);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ rows: [], timedOut: false, error: String(e) });
    });
    child.on("close", () => {
      clearTimeout(timer);
      const rows = out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
      resolve({ rows, timedOut, error: !timedOut && rows.length < (job.kind === "pattern" ? 2 : job.texts.length) ? err.slice(0, 400) || "child ended early" : null });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(job));
  });
}

const fmt = (ms) => (ms === undefined ? "-" : ms < 10 ? ms.toFixed(2) : ms.toFixed(0));
/** The failure text of one growth result: both times, the ratio, the sizes and the load (a high load explains a noisy run). */
const growthText = (why, label, name, g) =>
  `"${why}" ${label} on "${name}": grows ${g.ratio.toFixed(1)}x (limit ${MAX_GROWTH}x) for ${g.sizes.large / g.sizes.small}x the size; ${fmt(g.small)} ms at ${g.sizes.small / KB} KB -> ${fmt(g.large)} ms at ${g.sizes.large / KB} KB, ${g.repeats} repeats (small) and ${g.repeatsLarge} (large) per run, load ${g.load.toFixed(1)}`;
/** The absolute mark, scaled: the fastest per-call time at the large size, per 1 MB. */
const perMb = (g) => g.large / (g.sizes.large / MB);
/** Every measurement, printed as a table at the end so a run can be pasted into a report. */
const table = [];
afterAll(() => {
  console.log(["| kind | entry | input | t(128 KB) ms | t(2 MB) ms (scan: 1 MB) | ratio | load |", "|---|---|---|---|---|---|---|", ...table].join("\n"));
});

/** Times one entry on each of its inputs (test() and the global replace in the same child). A timeout or error stops that entry (it is already a FAIL), so a broken tree still ends fast. */
async function measure(idx, why) {
  const rows = [];
  const inputs = inputsFor(why);
  for (const name of Object.keys(inputs)) {
    const texts = SIZES.map((n) => ({ size: n, text: build(`${why}|${name}`, inputs[name], n) }));
    const { rows: got, timedOut, error } = await runChild({ kind: "pattern", idx, small: SIZES[0], large: SIZES[1], texts }, idx);
    for (const mode of ["test", "drain"]) {
      const g = got.find((r) => r.mode === mode);
      const ratioCell = g ? `${g.ratio.toFixed(1)}${g.large < FLOOR_MS ? " ratio skipped (2 MB < 5 ms)" : ""}` : "-";
      table.push(`| pattern ${mode} | ${why} | ${name} | ${fmt(g?.small)} | ${fmt(g?.large)} | ${ratioCell} | ${g ? g.load.toFixed(1) : "-"} |`);
      if (g) rows.push({ name, mode, g });
    }
    if (timedOut) {
      // A kill leaves no row for the gate that was running: the stuck size is not known, only that one of the sizes up to 2 MB did not finish.
      rows.push({ name, mode: "fail", text: `TIMEOUT (> ${CHILD_TIMEOUT_MS} ms) on "${why}" with input "${name}" (sizes ${SIZES.map((n) => n / KB).join(" and ")} KB)` });
      break;
    }
    if (error) {
      rows.push({ name, mode: "fail", text: `child failed on "${why}", input "${name}": ${error}` });
      break;
    }
  }
  return rows;
}

describe("D-S2-2: every secret pattern is linear on hostile input", () => {
  // The guard that keeps this file honest when someone adds an entry.
  // Spec: D-S2-2 scan speed — every SECRET_CONTENT entry has hostile inputs of its own (meter: the HOSTILE table has a key for the entry's reason text)
  it("every SECRET_CONTENT entry has hostile inputs defined here", () => {
    const missing = SECRET_CONTENT.map(([, why]) => why).filter((why) => !HOSTILE[why]);
    expect(missing).toEqual([]);
    expect(SECRET_CONTENT.length).toBeGreaterThan(0);
  });

  // Spec: D-S3-5 - the attack inputs of D-S3-1 to D-S3-3 are in the meter: 2 MB of A, A_PASSWORD repeated, DB_PASSWORD= + letters, x.password: + letters (.yml), 2 MB of dots, CLIENT_SECRET=" + spaces.
  it("the round-3 attack inputs are in the meter", () => {
    const names = (why) => (HOSTILE[why] ?? []).map(([n]) => n);
    expect(names("a password")).toEqual(expect.arrayContaining(["2 MB of 'A'", "'A_PASSWORD' repeated, no newline", "'DB_PASSWORD=' then letters", "'x.password: ' then letters (a .yml file)", "2 MB of '.'"]));
    expect(names("a secret value (JWT_SECRET and the like)")).toContain("'CLIENT_SECRET=\"' then spaces");
    expect(SECRET_CONTENT.filter(([, , rule]) => rule)).toHaveLength(2);
  });

  // One measurement per entry, shared by its two tests. All entries start at once; runChild lets MAX_CHILDREN of them run.
  const runs = new Map();
  const once = (idx, why) => {
    if (!runs.has(idx)) runs.set(idx, measure(idx, why));
    return runs.get(idx);
  };
  beforeAll(() => {
    SECRET_CONTENT.forEach(([, why], idx) => void once(idx, why));
  });

  SECRET_CONTENT.forEach(([, why], idx) => {
    const failures = (rows) => rows.filter((r) => r.mode === "fail").map((r) => r.text);
    const label = (mode) => (mode === "test" ? "test()" : "replace()");

    // Spec: D-S2-2 scan speed — each pattern ≤ 50 ms per 1 MB (100 ms at the 2 MB size), as scanForSecret runs it (test) and as redactSecrets runs it (global replace) (meter: growthGate, fastest per-call time of 7 interleaved rounds of runs of at least 20 ms, after 3 warm-ups, scaled to 1 MB)
    // Strict mode only (SAFEHISTORY_STRICT_SPEED=1); in guard mode this test is skipped and the 1000 ms per MB cap in the test below applies.
    it.skipIf(!STRICT)(`entry ${idx} "${why}": ≤ ${MAX_PATTERN_MS_PER_MB} ms per 1 MB (${MAX_PATTERN_MS} ms at 2 MB), test() and global replace [strict]`, async () => {
      const rows = await once(idx, why);
      const bad = failures(rows);
      for (const r of rows) if (r.mode !== "fail" && perMb(r.g) > MAX_PATTERN_MS_PER_MB) bad.push(`"${why}" ${label(r.mode)} on "${r.name}": ${fmt(perMb(r.g))} ms per 1 MB > ${MAX_PATTERN_MS_PER_MB} (${fmt(r.g.large)} ms at 2 MB, fastest of 7 rounds, load ${r.g.load.toFixed(1)})`);
      expect(bad).toEqual([]);
    }, 300_000);

    // Spec: D-S2-2 — every secret pattern linear on hostile input (meter: fastest of 7 interleaved rounds, ratio <= 16^1.5 when the 2 MB time >= 5 ms; <= 50 ms per MB always)
    // In guard mode the always-mark is 1000 ms per MB, in strict mode 50 ms per MB (the test above).
    // Guard mode (runs in both modes): the growth gate unchanged, plus the absolute cap of 1000 ms per MB (judgeGrowth markMsPerMB), plus a 30 000 ms timeout.
    it(`entry ${idx} "${why}": t(2 MB) / t(128 KB) ≤ ${MAX_GROWTH} when t(2 MB) ≥ ${FLOOR_MS} ms, and ≤ ${GUARD_MS_PER_MB} ms per 1 MB [guard]`, async () => {
      const rows = await once(idx, why);
      const bad = failures(rows);
      for (const r of rows) {
        if (r.mode === "fail") continue;
        const j = judgeGrowth({ ...r.g, floorMs: FLOOR_MS, markMsPerMB: GUARD_MS_PER_MB });
        if (!j.ok) bad.push(`${growthText(why, label(r.mode), r.name, r.g)} | ${j.reasons.join("; ")}`);
      }
      expect(bad).toEqual([]);
    }, GUARD_TIMEOUT_MS);
  });
});

describe("growthGate: known answers (run before trusting the meter)", () => {
  // Sizes are smaller than the real ones (8 KB and 128 KB, still 16x) so that the quadratic fake ends in seconds: its 2 MB run would take minutes.
  const FAKE = { small: 8 * KB, large: 128 * KB };
  const limit = (FAKE.large / FAKE.small) ** 1.5;
  const text = (n) => "a".repeat(n);
  let sink = 0; // keeps the fakes' results alive so the engine cannot drop the loops

  // Spec: D-S2-2 scan speed — a linear fake (one pass, counts a character) passes the growth gate (meter: growthGate on a 16x size step, limit 16^1.5 = 64)
  it("a linear fake passes the growth gate", () => {
    const linear = (s) => {
      let n = 0;
      for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 97) n++;
      sink += n;
    };
    const g = growthGate(linear, text, FAKE);
    console.log(`growthGate known answer, linear: ${growthText("fake", "linear", "a-run", g)}`);
    // floorMs 0: the fake is fast, so the default floor would skip the ratio and prove nothing. Mark off: the fake runs at 128 KB, not 2 MB.
    const j = judgeGrowth({ ...g, floorMs: 0, markMsPerMB: Infinity });
    expect(j.skippedRatio).toBe(false);
    expect(g.ratio).toBeLessThanOrEqual(limit);
    expect(j.ok).toBe(true);
  }, 60_000);

  // Spec: D-S2-2 scan speed — a quadratic fake (nested loops, the inner one steps 256 over the rest of the string) fails the growth gate (meter: growthGate on a 16x size step, limit 16^1.5 = 64)
  it("a quadratic fake fails the growth gate", () => {
    const quadratic = (s) => {
      let n = 0;
      for (let i = 0; i < s.length; i++) for (let j = i; j < s.length; j += 256) if (s.charCodeAt(j) === 97) n++;
      sink += n;
    };
    const g = growthGate(quadratic, text, FAKE);
    console.log(`growthGate known answer, quadratic: ${growthText("fake", "quadratic", "a-run", g)}`);
    // The fake must take at least the floor at its large size, or the default judge would skip the ratio and the test would prove nothing.
    expect(g.large).toBeGreaterThanOrEqual(FLOOR_MS);
    expect(g.ratio).toBeGreaterThan(limit);
    const j = judgeGrowth({ ...g, markMsPerMB: Infinity });
    expect(j.skippedRatio).toBe(false);
    expect(j.ok).toBe(false);
    expect(sink).toBeGreaterThan(0);
  }, 120_000);

  // Spec: D-S2-2 scan speed — growthGate returns both sizes, the repeat counts and the load, and a failure message names them (meter: the returned object and growthText)
  it("returns its fields and a failure text names times, ratio, sizes and load", () => {
    const g = growthGate((s) => s.length, text, { small: 1 * KB, large: 16 * KB });
    expect(g).toMatchObject({ sizes: { small: 1 * KB, large: 16 * KB } });
    for (const k of ["small", "large", "ratio", "load", "repeats", "repeatsLarge"]) expect(Number.isFinite(g[k])).toBe(true);
    expect(g.repeats).toBeGreaterThanOrEqual(1);
    const msg = growthText("w", "test()", "in", { small: 1.5, large: 30, ratio: 20, load: 7.2, repeats: 8, repeatsLarge: 1, sizes: { small: 128 * KB, large: 2 * MB } });
    for (const part of ["1.50 ms", "30 ms", "20.0x", "128 KB", "2048 KB", "load 7.2"]) expect(msg).toContain(part);
  });
});

describe("judgeGrowth: the floor and the mark (pure)", () => {
  const sizes = { small: 128 * KB, large: 2 * MB };
  // Spec: D-S2-2 — every secret pattern linear on hostile input (meter: fastest of 7 interleaved rounds, ratio <= 16^1.5 when the 2 MB time >= 5 ms; <= 50 ms per MB always)
  it("ratio 80 at 0.79 ms (2 MB) passes and the ratio is skipped", () => {
    expect(judgeGrowth({ small: 0.79 / 80, large: 0.79, ratio: 80, sizes })).toEqual({ ok: true, skippedRatio: true, reasons: [] });
  });
  // Spec: D-S2-2 — same meter: at the floor the ratio counts
  it("ratio 80 at 6 ms (2 MB) fails on the ratio", () => {
    const j = judgeGrowth({ small: 6 / 80, large: 6, ratio: 80, sizes });
    expect(j.ok).toBe(false);
    expect(j.skippedRatio).toBe(false);
    expect(j.reasons.join()).toContain("ratio 80.0 > limit 64");
  });
  // Spec: D-S2-2 — same meter: the mark applies with a good ratio
  it("120 ms at 2 MB (60 ms per MB) fails on the mark even with ratio 10", () => {
    const j = judgeGrowth({ small: 12, large: 120, ratio: 10, sizes });
    expect(j.ok).toBe(false);
    expect(j.reasons.join()).toContain("60.0 ms per 1 MB > mark 50");
  });
  // Spec: D-S2-2 — same meter: the mark has no exception for a skipped ratio
  it("the mark applies when the ratio is skipped (floor raised above the time)", () => {
    const j = judgeGrowth({ small: 1, large: 120, ratio: 10, sizes, floorMs: 1000 });
    expect(j.skippedRatio).toBe(true);
    expect(j.ok).toBe(false);
  });
});

describe("D-S2-2: the whole scan and the redaction stay fast", () => {
  // Every input the entries use, once each (hostile ones are named by entry): the whole scan runs all entries on each.
  // The third item is the file name the scan is given: D-S3-3 runs only for a config file, so its attack input is scanned as a .yml.
  const all = [...Object.entries(GENERIC).map(([name, f]) => [name, f, "x.txt"]), ...Object.entries(HOSTILE).flatMap(([why, list]) => list.map(([name, f, file]) => [`${why}: ${name}`, f, file ?? "x.txt"]))];

  // One measurement per function, shared by its guard test and its strict test. All inputs start at once; runChild lets MAX_CHILDREN of them run.
  const measureAll = (kind) => {
    const results = all.map(async ([name, f, file]) => {
      const n = kind === "scan" ? 1024 * KB : REDACT_CHARS;
      const text = kind === "scan" ? build(`all|${name}`, f, n) : build(`all|${name}`, f, 256 * KB).slice(0, REDACT_CHARS);
      const { rows, timedOut, error } = await runChild(kind === "scan" ? { kind, file, texts: [{ size: n, text }] } : { kind, texts: [{ size: n, text }] });
      const t = rows[0]?.[kind];
      table.push(kind === "scan" ? `| scanForSecret | (all entries) | ${name} | - | ${fmt(t)} | - | - |` : `| redactSecrets | (all entries) | ${name} | ${fmt(t)} | - | - | - |`);
      return { name, t, timedOut, error };
    });
    return Promise.all(results);
  };
  const memo = {};
  const measured = (kind) => (memo[kind] ??= measureAll(kind));
  /** The problems of one measurement list against a mark in ms. */
  const problems = (kind, list, markMs) => {
    const what = kind === "scan" ? `scanForSecret on input "%" at 1024 KB` : `redactSecrets on input "%" at ${REDACT_CHARS} characters`;
    const bad = [];
    for (const { name, t, timedOut, error } of list) {
      if (timedOut) bad.push(`TIMEOUT (> ${CHILD_TIMEOUT_MS} ms): ${what.replace("%", name)}`);
      else if (error) bad.push(`child failed on ${what.replace("%", name)}: ${error}`);
      else if (t > markMs) bad.push(`${kind === "scan" ? "scanForSecret" : "redactSecrets"} on "${name}": ${fmt(t)} ms > ${markMs}`);
    }
    return bad;
  };

  // Spec: D-S2-2 scan speed — the whole scanForSecret ≤ 100 ms per 1 MB file, on every input (meter: performance.now, fastest of 5 rounds after 1 warm-up)
  // Strict mode only (SAFEHISTORY_STRICT_SPEED=1); the guard test below has the 1000 ms cap.
  it.skipIf(!STRICT)(`scanForSecret on a 1 MB file ≤ ${MAX_SCAN_MS} ms, on every input [strict]`, async () => {
    expect(problems("scan", await measured("scan"), MAX_SCAN_MS)).toEqual([]);
  }, 600_000);

  // Spec: D-S2-2 scan speed — the whole scanForSecret stays under the guard cap on every input (guard mode, both modes run it): ≤ 1000 ms per 1 MB file (meter: performance.now, fastest of 5 rounds after 1 warm-up)
  it(`scanForSecret on a 1 MB file ≤ ${GUARD_SCAN_MS} ms, on every input [guard]`, async () => {
    expect(problems("scan", await measured("scan"), GUARD_SCAN_MS)).toEqual([]);
  }, GUARD_TIMEOUT_MS);

  // Spec: D-S2-2 scan speed — redactSecrets on 20 000 characters ≤ 100 ms, on every input (meter: performance.now, fastest of 5 rounds after 1 warm-up)
  // Strict mode only (SAFEHISTORY_STRICT_SPEED=1); the guard test below has the 1000 ms cap.
  it.skipIf(!STRICT)(`redactSecrets on ${REDACT_CHARS} characters ≤ ${MAX_REDACT_MS} ms, on every input [strict]`, async () => {
    expect(problems("redact", await measured("redact"), MAX_REDACT_MS)).toEqual([]);
  }, 600_000);

  // Spec: D-S2-2 scan speed — redactSecrets on 20 000 characters stays under the guard cap on every input (guard mode, both modes run it): ≤ 1000 ms per call (meter: performance.now, fastest of 5 rounds after 1 warm-up)
  it(`redactSecrets on ${REDACT_CHARS} characters ≤ ${GUARD_REDACT_MS} ms, on every input [guard]`, async () => {
    expect(problems("redact", await measured("redact"), GUARD_REDACT_MS)).toEqual([]);
  }, GUARD_TIMEOUT_MS);
});
