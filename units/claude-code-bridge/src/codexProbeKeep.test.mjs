// @vitest-environment node
/**
 * S-PROBE-1 (2026-12-21): one slow background check must not overrule a Codex that worked.
 * Seen: Kai's Mac at load 43 to 46; a send got "Could not start Codex: timed out" at once, and about 2 minutes later the same send went through.
 * The stand-in's initialize is made slow past the probe's 12 s limit from its Nth call (FAKE_CODEX_SLOW_INIT_COUNTER / _FROM).
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";

let bridge, dir, base, secret, lines, clock, env;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 40000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await delay(50); } throw new Error("timed out waiting"); };
const headers = () => ({ "content-type": "application/json", "x-bridge-secret": secret });

/** `slowFrom`: the initialize call (1 is the first probe) from which the stand-in is slow. `ownCodex`: run a copy of the stand-in that a test can delete. */
async function start({ slowFrom, codexBin, ownCodex = false } = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-probekeep-")));
  fs.mkdirSync(path.join(dir, "codex-home"));
  if (ownCodex) { codexBin = path.join(dir, "codex-copy.mjs"); fs.copyFileSync(FAKE_CODEX, codexBin); fs.chmodSync(codexBin, 0o755); }
  lines = [];
  clock = 1_000_000;
  // The bridge reads this object at each start of a child, so a test changes what the next Codex does by changing it.
  env = { ...process.env, CODEX_HOME: path.join(dir, "codex-home"), FAKE_CODEX_ACCOUNT: "chatgpt", FAKE_CODEX_SLOW_INIT_COUNTER: path.join(dir, "init-count"), FAKE_CODEX_SLOW_INIT_FROM: String(slowFrom ?? 99), FAKE_CODEX_SLOW_INIT_MS: "30000" };
  bridge = createBridge({
    port: 0, claudeBin: FAKE_CLAUDE, codexBin: codexBin ?? FAKE_CODEX, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, log: (l) => lines.push(String(l)), now: () => clock,
    platformOpts: { codexKeepEnv: Object.keys(env).filter((n) => n.startsWith("FAKE_CODEX_")) }, env,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}
afterEach(async () => { await bridge?.close(); bridge = undefined; if (dir) await removeTestDir(dir); dir = undefined; });

const codexEntry = async () => (await (await fetch(`${base}/v1/hello`, { headers: headers() })).json()).engines.find((e) => e.id === "codex");
const settled = () => until(async () => { const c = await codexEntry(); return c.checking ? null : c; });
const initCount = () => { try { return Number(fs.readFileSync(path.join(dir, "init-count"), "utf8")); } catch { return 0; } };
const send = () => fetch(`${base}/v1/turn`, { method: "POST", headers: headers(), body: JSON.stringify({ system: "You are the agent.", prompt: "hello", engine: "codex" }) });
/** A second, later check that hello starts, once the good result is older than its 30 s refresh age. */
const checkAgain = async () => { clock += 31_000; await codexEntry(); return settled(); };

describe("S-PROBE-1: a failed check does not overrule a Codex that worked", () => {
  it("good, then a slow second check: hello still says ready, the send starts, and the log names the limit that ran out", async () => {
    await start({ slowFrom: 2 });
    expect((await settled()).ready).toBe(true);
    const after = await checkAgain();
    expect(initCount()).toBe(2);
    expect(after.ready).toBe(true);
    expect(after.reason).toBeUndefined();
    expect(lines.filter((l) => /codex probe/.test(l)).join("\n")).toMatch(/initialize 12000 ms/);
    env.FAKE_CODEX_SLOW_INIT_FROM = "99";
    const res = await send();
    expect(res.status).toBe(200);
    await res.text();
    expect(initCount()).toBe(3); // the turn itself; no fresh check for a good result
  }, 90000);

  it("a failed check does not stop a send: the turn starts Codex itself, with its own limit", async () => {
    await start({ slowFrom: 1 });
    expect((await settled()).ready).toBe(false);
    env.FAKE_CODEX_SLOW_INIT_FROM = "99";
    const res = await send();
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/event: message/);
    expect(initCount()).toBe(2); // the failed check and the turn: no check in between
  }, 60000);

  it("really missing: refused at once, with no second check", async () => {
    await start({ codexBin: path.join(os.tmpdir(), "no-such-codex-binary-xyz") });
    const first = await settled();
    expect(first.ready).toBe(false);
    expect(first.installed).toBe(false);
    const t0 = Date.now();
    const res = await send();
    // The turn starts and ends at once with the not-installed sentence (an error event); no check is run for it.
    expect(await res.text()).toMatch(/event: error[\s\S]*not installed/i);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(initCount()).toBe(0);
  }, 30000);
});

describe("S-PROBE-1: an answer still replaces a good result at once", () => {
  for (const [what, account] of [["a sign-out", "none"], ["a change to an API key", "apiKey"], ["an error reply to account/read", "error"]]) {
    it(what, async () => {
      await start();
      expect((await settled()).ready).toBe(true);
      env.FAKE_CODEX_ACCOUNT = account;
      const after = await checkAgain();
      expect(after.ready).toBe(false);
      expect(after.account).not.toBe("chatgpt");
      expect(lines.some((l) => /is kept/.test(l))).toBe(false);
    }, 30000);
  }

  it("Codex removed: the next check says not installed, at once", async () => {
    await start({ ownCodex: true });
    expect((await settled()).ready).toBe(true);
    fs.rmSync(path.join(dir, "codex-copy.mjs"));
    const after = await checkAgain();
    expect(after.installed).toBe(false);
    expect(after.ready).toBe(false);
    expect(after.reason).toMatch(/not installed/i);
  }, 30000);
});
