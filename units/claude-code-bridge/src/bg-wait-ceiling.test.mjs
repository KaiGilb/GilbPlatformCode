// @vitest-environment node
/**
 * A background agent started from a code chat outlives the reply (increment 1 of the background-agent fix).
 * Spec: Background job runtime — a background agent from a code chat runs up to 10 h; only its own end, Stop, or a bridge restart ends it.
 *
 * Cause, measured on the real CLI (v2.1.332, repro-stream.log, 2026-11-30 22:36:57 UTC): print mode stops background tasks 10 minutes after the last
 * turn unless CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS is set, and when claude exits the bridge's reap ends everything the turn started.
 * Hermetic: the stand-in `claude` (fake-claude.mjs, prompt word BGWAIT) waits for its background child up to that ceiling on an INJECTED clock
 * (a file the test writes), so no test waits real minutes. The real CLI is exercised by the real run recorded in inc1-proof.log, not by CI.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BG_WAIT_CEILING_MS, createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { readJsonLines } from "./testJsonLines.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const MIN = 60_000;
const HOUR = 60 * MIN;
// On Windows the bridge looks at a turn's process tree only every 5 s (each look starts PowerShell) and not at the turn's start, so a stop a moment after
// the child started can honestly count 0 descendants there (seen in CI run 46533689626). Elsewhere the look runs every 40 ms here and must have seen the child.
const DESC = process.platform === "win32" ? "\\d+" : "[1-9]\\d*";

let dir;
let bridge;
let base;
let f; // the files this test and the stand-in share
let lines; // what the bridge logged
let clock; // the bridge's injected "now"

const until = async (fn, ms = 8000) => {
  for (let i = 0; i < ms / 20; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out waiting");
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const rows = (event) => (readJsonLines(f.log).filter((r) => r.event === event));
const stops = (reason) => lines.filter((l) => l.startsWith("turn-stop ") && (reason === undefined || l.includes(`reason=${reason} `)));
/** Moves both clocks: the stand-in's (how long since its last reply) and the bridge's own. */
const advance = (ms) => {
  clock.t += ms;
  fs.writeFileSync(f.clock, String(clock.t - clock.t0));
};

async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-bgw-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  f = { log: path.join(dir, "claude.log"), clock: path.join(dir, "clock"), signal: path.join(dir, "signal"), proof: path.join(dir, "proof"), env: path.join(dir, "ceiling") };
  lines = [];
  clock = { t0: 1_700_000_000_000, t: 1_700_000_000_000 };
  const env = { ...process.env, FAKE_CLAUDE_LOG: f.log, FAKE_BG_CLOCK: f.clock, FAKE_BG_SIGNAL: f.signal, FAKE_BG_PROOF: f.proof, FAKE_BG_ENVFILE: f.env, ...extra.env };
  // A value the person's own shell had must not matter: the bridge's value wins.
  if (!extra.keepInherited) env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = "600000";
  bridge = createBridge({
    port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", killGraceMs: 300, snapshotMs: 40,
    now: () => clock.t, log: (l) => lines.push(l), ...extra.opts, env,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  return (await res.json()).secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

/** Starts a code turn whose stand-in leaves a background child, and keeps the request open. Resolves when the child exists and has been seen by the bridge. */
async function bgTurn(secret) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "s", prompt: "BGWAIT", mode: "code" }) });
  expect(res.status).toBe(200);
  const t = { ctl, text: "", ended: false, turnId: "" };
  void (async () => {
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        t.text += Buffer.from(value).toString("utf8");
        t.turnId ||= /"turnId":"([0-9a-f]+)"/.exec(t.text)?.[1] ?? "";
      }
    } catch { /* aborted by the test */ }
    t.ended = true;
  })();
  await until(() => rows("bgchild").length > 0);
  t.claudePid = rows("run")[0].pid;
  t.kidPid = rows("bgchild")[0].pid;
  await new Promise((r) => setTimeout(r, 400)); // the stand-in has sent its result; the bridge's look at its process tree has run several times (snapshotMs 40)
  return t;
}

describe("the stand-in is a true model of the real CLI (known answer, no bridge)", () => {
  it("K0 with no ceiling given it stops its child at 10 minutes (600000); with one it does not", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-bgw-k0-"));
    const ff = { clock: path.join(dir, "clock"), signal: path.join(dir, "signal"), proof: path.join(dir, "proof"), env: path.join(dir, "ceiling"), log: path.join(dir, "log") };
    const run = async (ceiling) => {
      fs.rmSync(ff.clock, { force: true });
      const env = { ...process.env, FAKE_CLAUDE_LOG: ff.log, FAKE_BG_CLOCK: ff.clock, FAKE_BG_SIGNAL: ff.signal, FAKE_BG_PROOF: ff.proof, FAKE_BG_ENVFILE: ff.env };
      delete env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
      if (ceiling !== undefined) env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = ceiling;
      const c = spawn(process.execPath, [FAKE, "-p"], { env, stdio: ["pipe", "ignore", "ignore"] });
      let exited = false;
      c.on("exit", () => (exited = true));
      c.stdin.end("BGWAIT");
      await until(() => fs.existsSync(ff.env));
      await new Promise((r) => setTimeout(r, 200));
      fs.writeFileSync(ff.clock, String(11 * MIN));
      await new Promise((r) => setTimeout(r, 300));
      const out = exited;
      if (!exited) c.kill("SIGKILL");
      await until(() => exited);
      return out;
    };
    try {
      expect(await run(undefined)).toBe(true); // the real CLI's 10-minute stop
      expect(await run("36000000")).toBe(false); // the ceiling holds it
    } finally {
      await removeTestDir(dir, [ff.log]);
      dir = undefined;
    }
  });
});

describe("background agent ceiling (code turn)", () => {
  // Spec: Background job runtime — a background agent from a code chat runs up to 10 h; only its own end, Stop, or a bridge restart ends it.
  it("T1 env: a code turn passes CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=36000000, whatever the person's shell had", async () => {
    const secret = await start();
    const t = await bgTurn(secret);
    expect(fs.readFileSync(f.env, "utf8")).toBe("36000000"); // the inherited 600000 lost
    expect(BG_WAIT_CEILING_MS).toBe(36_000_000);
    fs.writeFileSync(f.signal, "x");
    await until(() => t.ended);
  });

  // Spec: Background job runtime — a background agent from a code chat runs up to 10 h; only its own end, Stop, or a bridge restart ends it.
  it("T2 outlives the reply: 11 minutes and 9 hours later the child lives and nothing is stopped; its own end ends the turn with one reap line", async () => {
    const secret = await start();
    const t = await bgTurn(secret);
    advance(11 * MIN);
    await new Promise((r) => setTimeout(r, 400));
    expect(alive(t.kidPid)).toBe(true);
    expect(alive(t.claudePid)).toBe(true);
    expect(stops()).toEqual([]);
    expect(t.ended).toBe(false);
    advance(9 * HOUR - 11 * MIN);
    await new Promise((r) => setTimeout(r, 400));
    expect(alive(t.kidPid)).toBe(true);
    expect(alive(t.claudePid)).toBe(true);
    expect(stops()).toEqual([]);
    expect(t.ended).toBe(false);
    fs.writeFileSync(f.signal, "x"); // the agent finishes by itself
    await until(() => fs.existsSync(f.proof));
    expect(fs.readFileSync(f.proof, "utf8")).toBe("done");
    await until(() => t.ended);
    expect(alive(t.claudePid)).toBe(false);
    expect(stops()).toHaveLength(1);
    expect(stops("reap")).toHaveLength(1);
    expect(stops("reap")[0]).toMatch(new RegExp(`^turn-stop reason=reap engine=claude turn=${t.turnId} pid=${t.claudePid} descendants=\\d+ turnAgeMs=\\d+$`));
    expect(Number(/turnAgeMs=(\d+)/.exec(stops("reap")[0])[1])).toBeGreaterThanOrEqual(9 * HOUR);
  });

  // Spec: Background job runtime — ... only its own end, Stop, or a bridge restart ends it.
  it("T3 Stop: cancelling while the child lives ends the whole group and every descendant, and writes reason=cancel", async () => {
    const secret = await start();
    const t = await bgTurn(secret);
    advance(3 * MIN);
    const r = await fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: t.turnId }) });
    expect(await r.json()).toEqual({ cancelled: true });
    await until(() => !alive(t.claudePid) && !alive(t.kidPid));
    await until(() => t.ended);
    expect(alive(t.kidPid)).toBe(false);
    expect(alive(t.claudePid)).toBe(false);
    // WHY this line: the reap after claude's exit kills the group anyway, so the end state alone cannot tell a Stop that signals the whole group
    // from one that kills only the parent. The graceful group SIGTERM (claude logs it) is what Stop must send first.
    // Windows has no SIGTERM to catch: the bridge ends the tree with taskkill /F, so the stand-in logs nothing there (as selfupdate.route.test.mjs).
    if (process.platform !== "win32") expect(rows("sigterm")).toHaveLength(1);
    expect(stops("cancel")).toHaveLength(1);
    expect(stops("cancel")[0]).toMatch(new RegExp(`^turn-stop reason=cancel engine=claude turn=${t.turnId} pid=${t.claudePid} descendants=${DESC} turnAgeMs=${3 * MIN}$`));
  });

  // Spec: Background job runtime — ... only its own end, Stop, or a bridge restart ends it.
  it("T4 restart: an update restart waits its current limit, then kills everything and writes reason=update-restart", async () => {
    const exits = [];
    let t;
    const secret = await start({
      env: { GILB_BRIDGE_SUPERVISED: "1" },
      opts: {
        updateRestart: { pollMs: 20, capMs: 500 }, // the limit, injected: the real one is 10 minutes
        exit: (c) => exits.push(c),
        updateRun: async () => {
          t = await bgTurn(secret);
          return { updated: true, from: "0.0.0", to: "0.0.1" };
        },
      },
    });
    await fetch(`${base}/v1/update`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: "{}" });
    const askedAt = Date.now();
    await new Promise((r) => setTimeout(r, 300));
    expect(exits).toEqual([]); // still waiting for the child (limit not reached)
    expect(alive(t.kidPid)).toBe(true);
    expect(stops("update-restart")).toEqual([]);
    await until(() => exits.length > 0, 15000);
    expect(Date.now() - askedAt).toBeGreaterThanOrEqual(450); // it did wait its limit
    expect(exits).toEqual([75]);
    await until(() => !alive(t.claudePid) && !alive(t.kidPid));
    expect(stops("update-restart")).toHaveLength(1);
    expect(stops("update-restart")[0]).toMatch(new RegExp(`^turn-stop reason=update-restart engine=claude turn=${t.turnId} pid=${t.claudePid} descendants=${DESC} turnAgeMs=\\d+$`));
  });

  // Spec: Background job runtime — ... only its own end, Stop, or a bridge restart ends it. (A page that leaves is a later increment; today it still stops the turn.)
  it("T5 request close: closing the HTTP request stops the child and writes reason=request-close", async () => {
    const secret = await start();
    const t = await bgTurn(secret);
    t.ctl.abort();
    await until(() => !alive(t.claudePid) && !alive(t.kidPid));
    expect(stops("request-close")).toHaveLength(1);
    expect(stops("request-close")[0]).toMatch(new RegExp(`^turn-stop reason=request-close engine=claude turn=${t.turnId} pid=${t.claudePid} descendants=${DESC} turnAgeMs=\\d+$`));
  });
});
