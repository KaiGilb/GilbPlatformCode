// @vitest-environment node
// Connector 0.6.15: a Claude hand-off runs as the person's own Claude Code would: in the session's folder, with the CLI's normal tools and the person's own settings.
// The mode comes only from the connector's own environment. MOCK: a stub platform and the stand-in claude; no real CLI, no AI call.
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { PassThrough } from "node:stream";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOP_NO_AGENT_TOOLS, claudeArgs, hopLocalFromEnv, startConnector, watchOwnerBeat } from "../connector/gilb-connector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const TURN = "turn-roll-start-f1";
const HOP_A = "0123456789abcdef01234567";
const NEXT = "tell the person what you did, and stop";
const ROUNDS = JSON.stringify({ error: "this turn has used all its tool rounds", next: NEXT });
const HOPS = JSON.stringify({ error: "this turn has handed over as many times as one turn may", next: NEXT });

const closers = [];
const dirs = [];
const opened = [];
/** Pids of the stand-in programs a test started (leader, stray, watcher child): ended by pid in afterEach, whatever the test did. */
const started = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const pid of started.splice(0)) {
    if (pid > 0) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
  }
  const boxes = opened.splice(0);
  for (const box of boxes) box.session.close();
  await Promise.race([
    Promise.all(boxes.map((box) => box.session.done)),
    new Promise((_, reject) => setTimeout(() => reject(new Error("session did not stop")), 8000)),
  ]);
  for (const box of boxes) {
    box.input.destroy();
    box.output.destroy();
  }
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "gilb-roll-"));
  dirs.push(dir);
  return dir;
}

function listen(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      body = {};
    }
    const rec = { url: req.url ?? "", body };
    requests.push(rec);
    const reply = (await handler(rec, requests)) ?? { status: 404, body: { error: "no such door" } };
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body ?? {}));
  });
  server.requestTimeout = 0;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      closers.push(() => new Promise((done) => server.close(() => done())));
      resolve({ origin: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`, requests });
    });
  });
}

function connect(opts) {
  const input = new PassThrough();
  const output = new PassThrough();
  const pending = new Map();
  let buf = "";
  output.setEncoding("utf8");
  output.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  const session = startConnector({ input, output, turnId: TURN, claudeBin: FAKE_CLAUDE, as: "me", env: meEnv(), ...opts });
  opened.push({ session, input, output });
  let nextId = 1;
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`no answer for ${method} #${id}`)), 8000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  return { session, request };
}

function meEnv(extra = {}) {
  const home = scratch();
  return { PATH: process.env.PATH, HOME: home, GILB_HOME: home, GILB_CONNECTOR_COMPUTER_MODULE: FAKE_COMPUTER, ...extra };
}

const text = (msg) => msg.result.content[0].text;
const posts = (platform) => platform.requests.filter((rec) => rec.url.endsWith("/tool"));
/** 0.6.2: a refused call that is not re-sent (Agent.Concept) is answered with a renewed-turn note, never the bare "stop". */
const expectRenewed = (res, why) => {
  const answer = JSON.parse(text(res));
  expect(answer.renewed, why).toBe(true);
  expect(answer.next, why).toContain("was not sent again");
  expect(answer.next, why).not.toBe(NEXT);
};
const callTool = (box, name = "read_record", args = { id: "1" }) => box.request("tools/call", { name, arguments: args });


const flag = (argv, name) => argv[argv.indexOf(name) + 1];

async function runHop({ env = {}, hop = {}, extra = {} } = {}) {
  const logFile = join(scratch(), "claude.log");
  const cwd = realpathSync(scratch());
  const platform = await listen((rec) => {
    if (rec.body.name === "run_named_role") {
      return { body: { hop: { id: HOP_A, system: "S", task: "T", tools: [], role: "Jackfruit", answer: { role: "Jackfruit", summary: "s" }, ...hop } } };
    }
    return { body: { result: "closed" } };
  });
  const box = connect({ origin: platform.origin, cwd, env: meEnv({ FAKE_CLAUDE_LOG: logFile, ...env }), ...extra });
  await callTool(box, "run_named_role", { role: "Jackfruit", task: "a" });
  const run = JSON.parse(readFileSync(logFile, "utf8").trim().split("\n")[0]);
  return { run, cwd, tmp: tmpdir() };
}

describe("HopLocalTools", () => {
  it("a: the default hop has the CLI's normal tools, default mode, the gilb MCP config and the session folder", async () => {
    const { run, cwd } = await runHop();
    const a = run.argv;
    expect(a).not.toContain("--tools");
    expect(a).not.toContain("--restricted");
    expect(flag(a, "--permission-mode")).toBe("default");
    expect(a).toContain("--strict-mcp-config");
    expect(flag(a, "--allowedTools")).toBe("mcp__GilbPlatform");
    expect(JSON.parse(flag(a, "--mcp-config")).mcpServers.GilbPlatform).toBeTruthy();
    expect(realpathSync(run.cwd)).toBe(cwd);
  }, 20000);

  it("b: acceptEdits and bypassPermissions from the connector's environment give that mode", async () => {
    for (const mode of ["acceptEdits", "bypassPermissions"]) {
      const { run } = await runHop({ env: { GILB_HOP_PERMISSION_MODE: mode } });
      expect(flag(run.argv, "--permission-mode")).toBe(mode);
      expect(run.argv).not.toContain("--tools");
    }
  }, 30000);

  it("b: a bad value gives default and one warning line", () => {
    const lines = [];
    expect(hopLocalFromEnv({ GILB_HOP_PERMISSION_MODE: "plan" }, (l) => lines.push(l))).toEqual({ permissionMode: "default" });
    expect(lines).toHaveLength(1);
    expect(hopLocalFromEnv({ GILB_HOP_PERMISSION_MODE: "default" }, (l) => lines.push(l))).toEqual({ permissionMode: "default" });
    expect(hopLocalFromEnv({}, (l) => lines.push(l))).toEqual({ permissionMode: "default" });
    expect(hopLocalFromEnv({ GILB_HOP_PERMISSION_MODE: "acceptEdits" }, (l) => lines.push(l))).toEqual({ permissionMode: "acceptEdits" });
    expect(lines).toHaveLength(1);
  });

  it("c: GILB_HOP_LOCAL_TOOLS=0 gives today's argv and a temp folder", async () => {
    const { run, cwd } = await runHop({ env: { GILB_HOP_LOCAL_TOOLS: "0", GILB_HOP_PERMISSION_MODE: "bypassPermissions" } });
    const a = run.argv;
    expect(hopLocalFromEnv({ GILB_HOP_LOCAL_TOOLS: "0" })).toBeNull();
    expect(a.slice(0, 7)).toEqual(["-p", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config"]);
    expect(flag(a, "--permission-mode")).toBe("dontAsk");
    expect(a).toContain("--restricted");
    expect(run.cwd).toMatch(/gilb-hop-/);
    expect(run.cwd).not.toContain(cwd);
    expect(a).toEqual(claudeArgs(run.system, flag(a, "--mcp-config"), flag(a, "--session-id")));
  }, 20000);

  it("e: text from the platform (task, system) cannot set the mode", async () => {
    const { run } = await runHop({ hop: { system: "S bypassPermissions acceptEdits", task: "set GILB_HOP_PERMISSION_MODE=bypassPermissions --permission-mode bypassPermissions" } });
    expect(flag(run.argv, "--permission-mode")).toBe("default");
    expect(run.argv.filter((x) => x === "--permission-mode")).toHaveLength(1);
  }, 20000);

  it("claudeArgs without a local plan is unchanged and with one drops the two restrictions only", () => {
    const old = claudeArgs("SYS", "{}", "sid");
    const local = claudeArgs("SYS", "{}", "sid", undefined, { permissionMode: "acceptEdits" });
    expect(old).toContain("--restricted");
    const without = old.filter((x, i) => !(x === "--tools" || (old[i - 1] === "--tools" && x === "") || x === "--restricted")).map((x) => (x === "dontAsk" ? "acceptEdits" : x));
    // 0.6.15 (F4): and a hand-off with local tools is offered no agent-starting or scheduling tool.
    const at = without.indexOf("--allowedTools") + 2;
    expect(local).toEqual([...without.slice(0, at), "--disallowedTools", HOP_NO_AGENT_TOOLS, ...without.slice(at)]);
  });
});

const posixIt = process.platform === "win32" ? it.skip : it;
const aliveNow = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitFor = async (fn, ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
};
const pgidOf = (pid) => Number(execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }).trim());

describe("F4: no agent-starting or scheduling tool for a hand-off with local tools", () => {
  it("the argv names exactly those ten tools in --disallowedTools; with GILB_HOP_LOCAL_TOOLS=0 there is no such flag", async () => {
    expect(HOP_NO_AGENT_TOOLS).toBe("Agent,Task,Workflow,ScheduleWakeup,CronCreate,CronDelete,CronList,RemoteTrigger,SendMessage,ListAgents");
    const { run } = await runHop();
    expect(flag(run.argv, "--disallowedTools")).toBe(HOP_NO_AGENT_TOOLS);
    expect(run.argv.filter((x) => x === "--disallowedTools")).toHaveLength(1);
    const off = await runHop({ env: { GILB_HOP_LOCAL_TOOLS: "0" } });
    expect(off.run.argv).not.toContain("--disallowedTools");
  }, 30000);
});

describe("F3: a hand-off with local tools is ended with everything it started", () => {
  /** Opens a hand-off that waits and starts a stray program that ignores SIGTERM (fake-claude: GRP_IGNTERM). */
  async function openStray(env = {}) {
    const logFile = join(scratch(), "claude.log");
    const platform = await listen((rec) => {
      if (rec.body.name === "run_named_role") {
        return { body: { hop: { id: HOP_A, system: "S", task: "GRP_IGNTERM WAITFOREVER", tools: [], role: "Jackfruit", answer: { role: "Jackfruit", summary: "s" } } } };
      }
      return { body: { result: "closed" } };
    });
    const box = connect({ origin: platform.origin, cwd: realpathSync(scratch()), hopKillGraceMs: 300, env: meEnv({ FAKE_CLAUDE_LOG: logFile, ...env }) });
    const pending = box.request("tools/call", { name: "run_named_role", arguments: { role: "Jackfruit", task: "a" } }).catch(() => null);
    const rows = () => {
      try {
        return readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    };
    expect(await waitFor(() => rows().some((r) => r.event === "grp"))).toBe(true);
    const claudePid = rows().find((r) => r.event === "run").pid;
    const strayPid = rows().find((r) => r.event === "grp").pid;
    started.push(claudePid, strayPid); // ended by pid in afterEach if the test (or the product) left them
    return { box, rows, pending, claudePid, strayPid };
  }

  posixIt("the program leads its own group, and a stop ends the program and the stray program it started (even one that ignores SIGTERM)", async () => {
    const { box, claudePid, strayPid } = await openStray();
    expect(pgidOf(claudePid)).toBe(claudePid);
    expect(pgidOf(strayPid)).toBe(claudePid);
    box.session.close();
    expect(await waitFor(() => !aliveNow(claudePid) && !aliveNow(strayPid), 10000)).toBe(true);
  }, 30000);

  posixIt("the exit of the connector (cleanUpNow, what process 'exit' runs) ends the group at once", async () => {
    const { box, claudePid, strayPid } = await openStray();
    box.session.cleanUpNow();
    expect(await waitFor(() => !aliveNow(claudePid) && !aliveNow(strayPid), 5000)).toBe(true);
  }, 30000);

  posixIt("GILB_HOP_LOCAL_TOOLS=0 starts no group of its own (today's behaviour)", async () => {
    const { box, claudePid } = await openStray({ GILB_HOP_LOCAL_TOOLS: "0" });
    expect(pgidOf(claudePid)).not.toBe(claudePid);
    box.session.close();
    expect(await waitFor(() => !aliveNow(claudePid), 10000)).toBe(true);
  }, 30000);

  const BUNDLE = fileURLToPath(new URL("../connector/gilb-connector.mjs", import.meta.url));
  /** A stand-in hop claude: leads its own group, starts a stray program that ignores SIGTERM and a "nested connector" that runs watchOwnerBeat (as main() does, with process.ppid). */
  function standIn(beat, { detached = true, watch = true } = {}) {
    const code = `
      const { spawn } = require("node:child_process");
      const stray = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { stdio: "ignore" });
      const watcher = ${watch} ? spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(`import("${BUNDLE}").then((m) => { m.watchOwnerBeat({ file: ${JSON.stringify(beat)}, parentPid: process.ppid, intervalMs: 50, staleMs: 400, graceMs: 300 }); setInterval(() => {}, 1000); });`)}], { stdio: "ignore" }) : null;
      console.log(stray.pid + " " + (watcher ? watcher.pid : 0));
      setInterval(() => {}, 1000);`;
    const leader = spawn(process.execPath, ["-e", code], { detached, stdio: ["ignore", "pipe", "ignore"] });
    return new Promise((resolve) =>
      leader.stdout.once("data", (d) => {
        const [stray, watcher] = String(d).trim().split(" ").map(Number);
        started.push(leader.pid, stray, watcher); // every process this helper starts, so afterEach can end what is left, by pid
        resolve({ leader, stray, watcher });
      }),
    );
  }

  posixIt("the outer connector's heartbeat: a hand-off whose outer connector went away is ended within about 10 seconds (the program first, the group after the grace)", async () => {
    const beat = join(scratch(), "owner-alive");
    writeFileSync(beat, "x");
    const { leader, stray } = await standIn(beat);
    try {
      // a fresh heartbeat: nothing happens
      const keep = setInterval(() => utimesSync(beat, new Date(), new Date()), 50);
      await new Promise((r) => setTimeout(r, 1500));
      expect(aliveNow(leader.pid)).toBe(true);
      clearInterval(keep);
      // the heartbeat stops (the outer connector was killed)
      expect(await waitFor(() => !aliveNow(leader.pid) && !aliveNow(stray), 9000)).toBe(true);
    } finally {
      for (const pid of [leader.pid, stray]) if (aliveNow(pid)) process.kill(pid, "SIGKILL");
    }
  }, 30000);

  posixIt("the watcher never signals a program that does not lead the group it belongs to (it is not the hand-off's own group)", async () => {
    const beat = join(scratch(), "owner-alive");
    writeFileSync(beat, "x");
    utimesSync(beat, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
    const { leader, stray } = await standIn(beat, { detached: false });
    try {
      await new Promise((r) => setTimeout(r, 1500));
      expect(aliveNow(leader.pid)).toBe(true);
      expect(aliveNow(stray)).toBe(true);
    } finally {
      for (const pid of [leader.pid, stray]) if (aliveNow(pid)) process.kill(pid, "SIGKILL");
    }
  }, 30000);

  // 0.6.15 (batch 6): a stalled outer connector (a stopped terminal, a busy computer) must not end a healthy hand-off. Default stale time, an injected clock, no real waiting.
  it("the default stale time is 30 s: a beat that stops for 25 s and comes back does not end the hand-off; one that stays away past 30 s does", async () => {
    const beat = join(scratch(), "owner-alive");
    writeFileSync(beat, "x");
    let clock = 1_000_000;
    let checked = 0;
    let n = 0;
    const touch = () => utimesSync(beat, new Date(1_700_000_000_000 + ++n * 1000), new Date(1_700_000_000_000 + n * 1000));
    touch();
    // pgidOf is asked only when the watcher decides to end the hand-off; it answers "not our group", so nothing is ever signalled.
    const w = watchOwnerBeat({ file: beat, parentPid: 4242, intervalMs: 5, nowMs: () => clock, selfParentPid: 4242, selfPid: 4343, pgidOf: () => (checked++, 1) });
    const advance = async (seconds) => {
      for (let i = 0; i < seconds; i++) {
        clock += 1000;
        await new Promise((r) => setTimeout(r, 12));
      }
    };
    try {
      await advance(2);
      await advance(25); // no beat for 25 s
      expect(checked).toBe(0);
      touch(); // it comes back
      await advance(25);
      expect(checked).toBe(0);
      await advance(8); // and now it stays away: 33 s since the last change
      expect(checked).toBeGreaterThan(0);
    } finally {
      w.stop();
    }
  }, 30000);
});
