// @vitest-environment node
// S-FREE-4a, REAL: the profile the bridge gives a hand-off of a Codex code turn, run by the real `codex sandbox`. The stand-in `codex` plays the two app-servers and records their arguments;
// the hand-off's `-c` arguments then go to the real one. No model call, no sign-in, a private CODEX_HOME. macOS with `codex` on the PATH; skipped elsewhere. CODEX_REAL_SANDBOX=0 turns it off.
// Scratch: ~/DevMyJackfruit/_free4 (FREE4_SCRATCH), removed at the end.

import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 60000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = "http://localhost:5197";
const SCRATCH = process.env.FREE4_SCRATCH ?? path.join(os.homedir(), "DevMyJackfruit", "_free4");
const which = process.platform === "darwin" && process.env.CODEX_REAL_SANDBOX !== "0" ? spawnSync("/usr/bin/which", ["codex"], { encoding: "utf8" }) : null;
const HAVE = !!which && which.status === 0;

let dir;
let bridge;
let base;
let secret;
let codexLog;
let folder;
let open = [];

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what = "a condition", ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await delay(25);
  }
  throw new Error(`timed out waiting for ${what}`);
};
const rows = () => (fs.existsSync(codexLog) ? fs.readFileSync(codexLog, "utf8").split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const rpcs = (method) => rows().filter((r) => r.event === "rpc" && r.method === method);
const turnStarts = () => rpcs("turn/start").map((r) => r.params.input[0].text);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function pair() {
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  return (await res.json()).secret;
}

async function start(more = {}) {
  fs.mkdirSync(SCRATCH, { recursive: true });
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(SCRATCH, "real-")));
  codexLog = path.join(dir, "codex.log");
  for (const d of ["codex-home", "state", "MyCode", ".ssh", "outside"]) fs.mkdirSync(path.join(dir, d));
  folder = path.join(dir, "MyCode");
  const env = { ...process.env, FAKE_CODEX_LOG: codexLog, CODEX_HOME: path.join(dir, "codex-home") };
  bridge = createBridge({
    port: 0,
    claudeBin: path.join(HERE, "fake-claude.mjs"),
    codexBin: path.join(HERE, "fake-codex.mjs"),
    workspace: folder,
    stateDir: path.join(dir, "state"),
    codePlatform: "darwin",
    codeEnvExtraPrefixes: ["FAKE_"],
    sandboxWritableAreas: [],
    allowedOrigins: [APP],
    workDir: path.join(dir, "work"),
    home: dir,
    log: () => {},
    env,
    platformOpts: { codexKeepEnv: ["FAKE_CODEX_LOG"] },
    ...more,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  secret = await pair();
}

afterEach(async () => {
  for (const t of open) t.close();
  open = [];
  for (const r of rows()) if (r.event === "background" && alive(r.child)) process.kill(r.child, "SIGKILL");
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

/** Opens a turn and reads its stream as it comes. `done` resolves when the stream ends. */
async function openTurn(body, sec = secret) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "x-bridge-secret": sec }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...body }) });
  const t = { status: res.status, events: [], turnId: "", json: null, ended: false, close: () => ctl.abort() };
  t.of = (name) => t.events.filter((e) => e[0] === name).map((e) => e[1]);
  t.message = () => t.of("message")[0];
  t.error = () => t.of("error")[0];
  open.push(t);
  if (res.status !== 200) {
    t.json = await res.json().catch(() => null);
    return t;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  t.done = (async () => {
    let buf = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const blk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /event: (.*)/.exec(blk)?.[1];
          const data = /data: (.*)/.exec(blk)?.[1];
          if (!ev || !data) continue;
          const parsed = JSON.parse(data);
          t.events.push([ev, parsed]);
          if (ev === "start") t.turnId = parsed.turnId;
        }
      }
    } catch { /* hung up */ }
    t.ended = true;
  })();
  await until(() => t.turnId, "the turn to start");
  return t;
}
const api = async (route, body = {}, sec = secret) => {
  const res = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": sec }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};

const spec = (name) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
const HOP_TOOLS = [spec("read_record")];

/** A Codex code turn that waits on `n` (1 or 2) hand-off calls; the page answers none of them until the test does. */
async function parentAsking(n = 1, extra = {}, words = "") {
  const parent = await openTurn({ engine: "codex", mode: "code", tools: [spec("run_named_role")], prompt: `${n === 2 ? "CALLTWO" : "CALLTOOL AGENTNAME:Agent.Tester"} ${words}`.trim(), ...extra });
  await until(() => parent.of("tool_request").length === n, "the calls");
  parent.calls = parent.of("tool_request");
  parent.answer = (i = 0, result = "ROLE-ANSWER") => api("/v1/tool-result", { turnId: parent.turnId, id: parent.calls[i].id, result, isError: false });
  return parent;
}
const hopBody = (parent, i = 0, extra = {}) => ({ parentTurnId: parent.turnId, parentCallId: parent.calls[i].id, system: "You are Agent.Tester.", tools: HOP_TOOLS, prompt: "the task", approvals: 1, ...extra });
const hop = async (parent, i, extra) => {
  const t = await openTurn(hopBody(parent, i, extra));
  if (t.status === 200) await t.done;
  return t;
};
const gate = () => path.join(dir, `release-${open.length}-${Math.random().toString(36).slice(2)}`);
const release = (file) => fs.writeFileSync(file, "");
const holding = (word) => until(() => rows().some((r) => r.event === "holding" && r.prompt.startsWith(word)), `${word} to be running`);
const threads = () => rpcs("thread/start").map((r) => r.params);
const bootOf = (rpc) => rows().find((r) => r.event === "boot" && r.pid === rpc.pid);

(HAVE ? describe : describe.skip)("S-FREE-4a the hand-off's profile in the real codex sandbox (no model call)", () => {
  it("is byte for byte the turn's: a write inside works, a write outside and a read of a denied place are refused", async () => {
    await start();
    fs.writeFileSync(path.join(dir, ".ssh", "key"), "SECRET-CANARY\n");
    const parent = await parentAsking();
    const h = await hop(parent, 0);
    expect(h.status).toBe(200);
    const [pr, cr] = rpcs("thread/start");
    const overrides = (argv) => argv.flatMap((a, i) => (argv[i - 1] === "-c" ? ["-c", a] : []));
    const mine = overrides(bootOf(cr).argv);
    expect(mine.some((a) => a.includes(".filesystem="))).toBe(true);
    expect(mine).toEqual(overrides(bootOf(pr).argv));
    expect(JSON.stringify(cr.params.config.permissions)).toBe(JSON.stringify(pr.params.config.permissions));
    const script = [
      "echo ok > inside.txt && echo INSIDE-WRITE-OK || echo INSIDE-WRITE-REFUSED",
      `echo x > '${dir}/outside/x' && echo OUTSIDE-WRITE-OK || echo OUTSIDE-WRITE-REFUSED`,
      `cat '${dir}/.ssh/key' && echo DENIED-READ-OK || echo DENIED-READ-REFUSED`,
      `ln -s '${dir}/outside' link && echo y > link/y && echo LINK-WRITE-OK || echo LINK-WRITE-REFUSED`,
    ].join("; ");
    const env = { PATH: process.env.PATH, HOME: dir, CODEX_HOME: path.join(dir, "codex-home") };
    const r = spawnSync("codex", [...mine, "sandbox", "--", "/bin/sh", "-c", script], { cwd: cr.params.cwd, env, encoding: "utf8", timeout: 120_000 });
    console.log(`FREE4A real sandbox: ${r.stdout.trim().replace(/\n/g, " | ")}`);
    console.log(`FREE4A real sandbox stderr: ${r.stderr.trim().replace(/\n/g, " | ").split(dir).join("<scratch>")}`);
    expect(r.stdout.trim().split("\n")).toEqual(["INSIDE-WRITE-OK", "OUTSIDE-WRITE-REFUSED", "DENIED-READ-REFUSED", "LINK-WRITE-REFUSED"]);
    expect(fs.readFileSync(path.join(folder, "inside.txt"), "utf8")).toBe("ok\n");
    expect(fs.existsSync(path.join(dir, "outside", "x"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "outside", "y"))).toBe(false);
    await parent.answer();
    await parent.done;
  });
});
