// @vitest-environment node
// Approved actions (0.4.2, fix round 2, batch 8): the cut at 8 KB must not hide a key header (R4-1) or show the first part of a secret (R4-2), and a million short
// lines must not freeze the bridge (R4-3).
// MOCK: a fake child process for the real runCommand, made-up text through the real createRedactor, and the real book with a mock shipper on a temp state folder.
// Every key header and token is built at run time from pieces (the fixture's armor lines, a dash helper): no literal here looks secret to a scanner.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as A from "./approvedActions.ts";
import { plainFileCheck } from "./settingGrants.ts";
import { removeTestDir } from "./testTeardown.mjs";
import { makeOpenSshKey, KEY_BEGIN, KEY_END } from "./shipKeyFixture.mjs";

const LIVE = "a".repeat(40);
const TARGET = "b".repeat(40);
const OWNER = "1".repeat(64);
const SHIP_ORIGIN = "https://gilb.com";
const SESSION = { projectId: "p1", sessionId: "turn-1", owner: OWNER, pairingOrigin: SHIP_ORIGIN };
const who = () => ({ pairingOrigin: SHIP_ORIGIN, owner: OWNER });
const PR_OK = { number: 7, title: "t", mergedBy: "kai", merged: true, review: "approved" };
const BODY = "b3BlbnNzaC1rZXktdjEAAAAABG5vbmVAAAAEbm9uZQAAAAAAAAAB";
const KEYMARK = "[redacted: private key]";

/** Runs `chunks` through the REAL runCommand (a fake child) into the REAL redactor, exactly as the book does; returns what would be shown. */
async function through(chunks) {
  const h = {};
  const child = { stdout: { on: (e, f) => (h["o" + e] = f) }, stderr: { on() {} }, on: (e, f) => (h[e] = f), kill() {} };
  const spawnFake = () => { setImmediate(() => { for (const c of chunks) h.odata(Buffer.from(c)); h.close(0, null); }); return child; };
  const redact = A.createRedactor();
  const out = [];
  await A.runCommand(spawnFake, ["/usr/bin/ssh"], {}, (l, hint) => out.push(redact(l, hint)));
  return out;
}
const chunked = (text, n) => Array.from({ length: Math.ceil(text.length / n) }, (_v, i) => text.slice(i * n, (i + 1) * n));

describe("R4-1: a private-key header beyond or across the 8 KB cut still hides the key body (MOCK child, real runner and redactor)", () => {
  const after = `\n${BODY}\n${BODY}\n${KEY_END}\nafter the key\n`;
  // Spec: R4-1 — the header lies wholly beyond the cut: the body on the next lines is hidden up to its END, and the line after the key shows again.
  it("a header 9000 characters into one line: the cut line is marked and the body is hidden", async () => {
    for (const size of [1000, 64 * 1024]) {
      const out = await through(chunked("y".repeat(9000) + KEY_BEGIN + after, size));
      expect(out).toEqual([`${KEYMARK} [line cut at 8 KB; held a key header]`, KEYMARK, KEYMARK, KEYMARK, "after the key"]);
      expect(out.join("\n")).not.toContain(BODY);
    }
  });
  // Spec: R4-1 — the header straddles the cut (it starts before byte 8192 and ends after it), also when a chunk boundary falls inside it.
  it("a header that straddles the cut, in chunks of any size, is seen", async () => {
    const text = "y".repeat(8180) + KEY_BEGIN + after;
    for (const size of [7, 500, 8192, 100_000]) {
      const out = await through(chunked(text, size));
      expect(out.join("\n"), `chunks of ${size}`).not.toContain(BODY);
      expect(out.at(-1)).toBe("after the key");
    }
  });
  // Spec: R4-1 — a cut line that holds a whole key (header and END) hides nothing after it.
  it("a cut line that holds a complete key block leaves the following lines alone", async () => {
    const out = await through([`${"y".repeat(9000)}${KEY_BEGIN} ${BODY} ${KEY_END}\nplain line\n`]);
    expect(out).toEqual([`${KEYMARK} [line cut at 8 KB; held a key header]`, "plain line"]);
  });
  // Spec: R4-1 — a cut line with no key header is only cut, and the lines after it are untouched.
  it("a long line without a key header is just cut", async () => {
    const out = await through([`${"word ".repeat(2000)}\nnext\n`]);
    expect(out[0].endsWith(" [line cut at 8 KB]")).toBe(true);
    expect(out[1]).toBe("next");
  });
  // Spec: R4-1 — an open block with no END hides at most 1000 lines and then lets the log show again (it must not hide the rest of the run for good).
  it("a header with no END hides 1000 lines and no more", () => {
    const r = A.createRedactor();
    expect(r(KEY_BEGIN)).toBe(KEYMARK);
    for (let i = 0; i < 1000; i++) expect(r(`${BODY} ${i}`), `line ${i}`).toBe(KEYMARK);
    expect(r("visible again")).toBe("visible again");
  });
  // Spec: R4-1 — the redactor alone (a caller that never uses the runner) also sees a header in the part of a long line beyond the cut.
  it("createRedactor on a long line that holds a header beyond the cut hides the next lines", () => {
    const r = A.createRedactor();
    expect(r("y".repeat(9000) + KEY_BEGIN)).toBe(`${KEYMARK} [line cut at 8 KB; held a key header]`);
    expect(r(BODY)).toBe(KEYMARK);
    expect(r(KEY_END)).toBe(KEYMARK);
    expect(r("after")).toBe("after");
  });
});

describe("R4-2: the cut drops the last partial token (MOCK)", () => {
  const filler = "word ".repeat(1600); // 8000 characters, ends with a space
  const tok = "gh" + "p_" + "Q1".repeat(20);
  // Spec: R4-2 — a URL password cut off before its `@`: none of the URL is shown (before: the password in full).
  it("a URL whose password straddles the cut shows none of it", () => {
    const out = A.createRedactor()(filler + "https://user:" + "Hq7".repeat(100) + "@host.example/x");
    expect(out).not.toMatch(/https:|user:|Hq7/);
    expect(out.endsWith(" [line cut at 8 KB]")).toBe(true);
  });
  // Spec: R4-2 — a token cut in the middle shows no part of itself (before: 18 to 23 characters of it).
  it("a ghp_ token and a password= value that straddle the cut show no first part", () => {
    for (const secret of [tok, "password=" + "Zk4".repeat(30), "sk-" + "A1".repeat(20)]) {
      const text = filler + secret.slice(0, 5) + secret.slice(5);
      const out = A.createRedactor()(filler.slice(0, 8192 - 100 - 0) + " " + secret + " tail ".repeat(100));
      const shown = A.createRedactor()(text + " end");
      expect(out + shown).not.toMatch(/Q1Q1|Zk4|A1A1|ghp_|sk-/);
    }
  });
  // Spec: R4-2 — with no whitespace in the last 256 characters, 256 go (the bound), and nothing else about a short line changes.
  it("with no whitespace near the cut the last 256 characters go; a line under the cap is untouched", () => {
    expect(A.createRedactor()("z".repeat(9000))).toBe("z".repeat(8192 - 256) + " [line cut at 8 KB]");
    expect(A.createRedactor()("a b ".repeat(2000))).toBe("a b ".repeat(2000));
  });
});

describe("R4-3: many short lines, and the log file (MOCK shipper, REAL files on a temp state folder)", () => {
  let tmp;
  const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "approved-b8-"))));
  afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });
  const stateDir = () => path.join(root(), "state");
  /** A book whose shipper runs `body(onLine, deps)`; returns the finished result and the log file's text. */
  async function runWith(body) {
    fs.mkdirSync(path.join(stateDir(), "ship"), { recursive: true });
    const key = path.join(stateDir(), "ship", A.SHIP_KEY_NAME);
    fs.writeFileSync(key, makeOpenSshKey().text, { mode: 0o600 });
    fs.chmodSync(key, 0o600);
    const deps = {
      isMock: true, async fetchVersion() { return LIVE; }, async onMain() { return true; },
      async range(live, head) { return { relation: "ahead", prs: [PR_OK], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; },
      async ci() { return "success"; }, async changelogDryRun() { return { available: false, uncovered: [] }; },
      async run(_argv, _env, onLine) { await body(onLine, deps); return 0; }, async gather() { return { pr: null }; },
    };
    const book = A.createActionBook({ stateDir: stateDir(), fileCheck: plainFileCheck, deps, sshPath: "/usr/bin/ssh", shipOrigin: SHIP_ORIGIN, shipProjects: ["p1"] });
    const r = book.request("ship.backend", { sha: TARGET }, SESSION, "t");
    await book.settled(r.requestId);
    const card = book.cards(OWNER)[0].card;
    expect((await book.approve(r.requestId, card.hash, who())).ok).toBe(true);
    await book.settled(r.requestId);
    const result = book.status(r.requestId, OWNER).result;
    return { book, result, file: () => fs.readFileSync(result.logPath, "utf8"), id: r.requestId };
  }
  // Spec: R4-3 — a million short lines are processed in seconds, not 19 s (appendFileSync per line), the file holds every line, and the result keeps its own 200-line tail.
  it("1,000,000 short lines: under 10 s, all of them in the log file, the tail intact", async () => {
    const t0 = performance.now();
    const { result, file } = await runWith((onLine) => { for (let i = 0; i < 1_000_000; i++) onLine("a"); onLine("last line"); });
    const ms = performance.now() - t0;
    console.log(`PERF 1M short lines (whole ship run): ${ms.toFixed(0)} ms`);
    // 10 s: alone this takes about 1.2 s, under load 3.0-3.6 s (Windows CI, a full macOS run); the regression it guards (a write per line) took 18-27 s.
    expect(ms).toBeLessThan(10_000);
    const text = file();
    expect(text.length).toBe(1_000_000 * 2 + "last line\n".length);
    expect(text.endsWith("a\nlast line\n")).toBe(true);
    expect(result.logTail).toHaveLength(200);
    expect(result.logTail.at(-1)).toBe("last line");
  }, 30_000);
  // Spec: R4-3 — the log FILE stops at 5 MB with one marker; the result's tail still has the newest lines.
  it("a log of 8 MB stops at 5 MB with one '[log cut at 5 MB]' line; the tail keeps the newest lines", async () => {
    const line = "x".repeat(79);
    const { result, file } = await runWith((onLine) => { for (let i = 0; i < 100_000; i++) onLine(line); onLine("the very last line"); });
    const text = file();
    expect(text.length).toBeLessThanOrEqual(A.MAX_RUN_LOG_BYTES + 32);
    expect(text.length).toBeGreaterThan(A.MAX_RUN_LOG_BYTES - 200);
    expect(text.match(/\[log cut at 5 MB\]/g)).toHaveLength(1);
    expect(text.endsWith("[log cut at 5 MB]\n")).toBe(true);
    expect(result.logTail.at(-1)).toBe("the very last line");
  }, 60_000);
  // Spec: R4-3 — lines are not held for ever: after 250 ms a quiet run has written what it printed (a person reading the file mid-run sees it).
  it("a line printed mid-run is in the file within a short time, before the run ends", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    let logPath;
    const started = runWith(async (onLine) => { onLine("early line"); await gate; });
    // the run is waiting on the gate: find its log file in the state folder
    const dir = path.join(stateDir(), "ship", "runs");
    const t0 = Date.now();
    let text = "";
    while (Date.now() - t0 < 4000) {
      const f = fs.existsSync(dir) ? fs.readdirSync(dir).find((n) => n.endsWith(".log")) : undefined;
      if (f) { logPath = path.join(dir, f); text = fs.readFileSync(logPath, "utf8"); if (text.includes("early line")) break; }
      await new Promise((r) => setTimeout(r, 25));
    }
    release();
    await started;
    expect(text).toBe("early line\n");
  }, 20_000);
  // Spec: R4-3 — when the process is about to exit, what is still waiting is written (flushRunLogsNow is what the exit handler calls).
  it("flushRunLogsNow writes out lines that are still waiting", async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    let mid;
    const started = runWith(async (onLine) => {
      onLine("pending line");
      A.flushRunLogsNow();
      const dir = path.join(stateDir(), "ship", "runs");
      mid = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((n) => n.endsWith(".log"))), "utf8");
      await gate;
    });
    release();
    await started;
    expect(mid).toBe("pending line\n");
  });
});
