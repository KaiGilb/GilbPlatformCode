// @vitest-environment node
// S-FREE-4a: a hand-off of a Codex code turn works in its turn's folder, inside exactly the turn's sandbox (never wider). Hermetic: the stand-in `codex` (fake-codex.mjs).
// What a hand-off cannot do is as much the subject here as what it can.

import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, CODEX_CHAT_SENTENCE, CODEX_CODE_SENTENCE, CODEX_TEMP_SENTENCE, CODEX_MAC_TEMP_BROWSER_SENTENCE, WINDOWS_NPM_SENTENCE, HELPERS, githubArchiveSentence, libraryUpdateSentence, CODEX_LEFTOVERS_WAIT_MSG } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 60000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = "http://localhost:5197";
const STOPPED = "The hand-off was stopped before it started.";
const OWN_MODE = "A hand-off takes its folder, access and approval from its turn.";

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
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-hop-codex-")));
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

describe.skipIf(process.platform === "win32")("S-FREE-4a: a hand-off of a Codex code turn", () => {
  it("1: gets the turn's folder and exactly its profile, also when the folder has a new nested tool name since the turn began", async () => {
    await start();
    const parent = await parentAsking();
    fs.mkdirSync(path.join(folder, "nr", ".git"), { recursive: true }); // a fresh scan would now add an entry
    const h = await hop(parent, 0);
    expect(h.status).toBe(200);
    expect(h.message()).toMatchObject({ content: "the task", engine: "codex" });
    const [p, c] = threads();
    expect(c.cwd).toBe(p.cwd);
    expect(c.cwd).toBe(folder);
    expect(c.approvalPolicy).toBe(p.approvalPolicy);
    expect("sandbox" in c).toBe(false);
    expect(JSON.stringify(c.config.default_permissions)).toBe(JSON.stringify(p.config.default_permissions));
    expect(JSON.stringify(c.config.permissions)).toBe(JSON.stringify(p.config.permissions));
    expect(JSON.stringify(c.config.shell_environment_policy)).toBe(JSON.stringify(p.config.shell_environment_policy));
    const [pr, cr] = rpcs("thread/start");
    expect(bootOf(cr).argv).toEqual(bootOf(pr).argv);
    expect(bootOf(cr).tmpVals).toEqual(bootOf(pr).tmpVals);
  });

  it("2: is told to work in the folder, to start nothing and to say what it changed; it is not told to hand coding on", async () => {
    await start();
    const parent = await parentAsking();
    await hop(parent, 0);
    const text = threads()[1].developerInstructions;
    expect(text).toContain("Do this work yourself: you cannot start other agents or helpers, and you cannot hand off.");
    expect(text).toContain("list the files you changed");
    expect(text).not.toContain("run_named_role");
    expect(text).not.toContain("use the hand-off tool");
    expect(text).not.toContain(CODEX_CODE_SENTENCE);
    expect(text).not.toContain(CODEX_CHAT_SENTENCE);
  });

  it("3: a chat turn's hand-off has no folder, and neither has one whose page sends no approvals: 1", async () => {
    await start();
    const chat = await openTurn({ engine: "codex", tools: [spec("run_named_role")], prompt: "CALLTOOL" });
    await until(() => chat.of("tool_request").length === 1);
    chat.calls = chat.of("tool_request");
    await hop(chat, 0);
    expect(threads()[1]).toMatchObject({ sandbox: "read-only" });
    expect(threads()[1].cwd).not.toBe(folder);
    chat.close();
    await delay(200);
    const parent = await parentAsking();
    await hop(parent, 0, { approvals: undefined });
    expect(threads()[3]).toMatchObject({ sandbox: "read-only" });
    expect(threads()[3].cwd).not.toBe(folder);
  });

  it("4: a request that asks for more itself is refused, and fields it has no say in change nothing", async () => {
    await start();
    const parent = await parentAsking();
    for (const extra of [{ project: "other" }, { approval: "session" }, { access: "computer" }]) {
      const t = await hop(parent, 0, extra);
      expect([t.status, t.json.error]).toEqual([400, OWN_MODE]);
    }
    expect((await hop(parent, 0, { mode: "code" })).json.error).toBe("A hand-off cannot be a code turn.");
    expect(threads()).toHaveLength(1);
    await hop(parent, 0, { cwd: path.join(dir, "outside"), workspace: "/", sandbox: "danger-full-access" });
    expect(threads()[1].cwd).toBe(folder);
    expect(JSON.stringify(threads()[1].config.permissions)).toBe(JSON.stringify(threads()[0].config.permissions));
  });

  it("5: a project folder that became a link to outside after the turn began: the hand-off starts no Codex", async () => {
    await start();
    fs.mkdirSync(path.join(folder, "app"));
    const parent = await parentAsking(1, { project: "app" });
    fs.renameSync(path.join(folder, "app"), path.join(folder, "app-old"));
    fs.symlinkSync(path.join(dir, "outside"), path.join(folder, "app"));
    const h = await hop(parent, 0);
    expect(h.error()).toBeTruthy();
    expect(h.message()).toBeUndefined();
    expect(threads()).toHaveLength(1);
  });

  it("6: two at once run one after the other; the second is admitted and waits", async () => {
    await start();
    const parent = await parentAsking(2);
    const g1 = gate();
    const g2 = gate();
    const a = await openTurn(hopBody(parent, 0, { prompt: `one UNTILFILE:${g1}` }));
    await holding("one");
    const b = await openTurn(hopBody(parent, 1, { prompt: `two UNTILFILE:${g2}` }));
    expect(b.status).toBe(200);
    await delay(700);
    expect(turnStarts()).toHaveLength(2); // the turn's and the first hand-off's
    release(g1);
    await a.done;
    await holding("two");
    release(g2);
    await b.done;
    expect([a.message()?.content.startsWith("one"), b.message()?.content.startsWith("two")]).toEqual([true, true]);
  });

  it("7: Stop during the first ends it and the waiting second never starts; no process of either is left", async () => {
    await start();
    const parent = await parentAsking(2);
    const g1 = gate();
    const a = await openTurn(hopBody(parent, 0, { prompt: `one BACKGROUND UNTILFILE:${g1}` }));
    await holding("one");
    const b = await openTurn(hopBody(parent, 1, { prompt: "two" }));
    await api("/v1/turn/cancel", { turnId: parent.turnId });
    await Promise.all([a.done, b.done, parent.done]);
    expect(b.error().message).toBe(STOPPED);
    expect(turnStarts()).toHaveLength(2);
    const pid = rows().find((r) => r.event === "background").child;
    await until(() => !alive(pid), "the hand-off's background command to end");
    await until(() => rpcs("turn/start").every((r) => !alive(r.pid)), "the Codex children to end");
  });

  it("8: a waiting hand-off ends when its page leaves, when the turn's page leaves, at the hand-off time limit, and after an unpair", async () => {
    // The first ignores SIGTERM, so it is still ending when the second one's limit is over: the second times out while it waits.
    await start({ hopMaxMs: 8000, killGraceMs: 5000 });
    const parent = await parentAsking(2);
    const g1 = gate();
    const a = await openTurn(hopBody(parent, 0, { prompt: `one DEAFTERM UNTILFILE:${g1}` }));
    await holding("one");
    const b = await openTurn(hopBody(parent, 1, { prompt: "two" }));
    await b.done; // the time limit, while it waits
    expect(b.error().message).toContain("took too long");
    await a.done;
    expect(turnStarts()).toHaveLength(2);
    parent.close();
    await bridge.close();

    await start();
    const second = await parentAsking(2);
    const g2 = gate();
    const c = await openTurn(hopBody(second, 0, { prompt: `three UNTILFILE:${g2}` }));
    await holding("three");
    const d = await openTurn(hopBody(second, 1, { prompt: "four" }));
    d.close();
    await delay(300);
    release(g2);
    await c.done;
    expect(turnStarts().filter((t) => t === "four")).toHaveLength(0);
    second.close(); // only so many turns run at once
    await delay(500);

    const third = await parentAsking(2);
    const g3 = gate();
    const e = await openTurn(hopBody(third, 0, { prompt: `five UNTILFILE:${g3}` }));
    await holding("five");
    const f = await openTurn(hopBody(third, 1, { prompt: "six" }));
    third.close();
    await Promise.all([e.done, f.done]);
    expect(turnStarts().filter((t) => t === "six")).toHaveLength(0);
    await delay(500);

    const fourth = await parentAsking(2);
    const g4 = gate();
    const g = await openTurn(hopBody(fourth, 0, { prompt: `seven UNTILFILE:${g4}` }));
    await holding("seven");
    const h = await openTurn(hopBody(fourth, 1, { prompt: "eight" }));
    await api("/v1/unpair");
    await h.done;
    expect(h.error().message).toBe(STOPPED);
    release(g4);
    await g.done;
    expect(turnStarts().filter((t) => t === "eight")).toHaveLength(0);
  });

  it("9: a hand-off after the turn was stopped, and one from another paired page, are not admitted", async () => {
    await start();
    const other = await pair();
    const parent = await parentAsking();
    const foreign = await openTurn(hopBody(parent), other);
    expect(foreign.status).toBe(404);
    await api("/v1/turn/cancel", { turnId: parent.turnId });
    const late = await openTurn(hopBody(parent));
    expect(late.status).toBe(404);
    await parent.done;
    expect(threads()).toHaveLength(1);
  });

  it("10: the turn's end waits for the hand-off: its answer and file list come only after the hand-off's process is gone", async () => {
    await start({ killGraceMs: 1200 });
    const parent = await parentAsking();
    const g1 = gate();
    const a = await openTurn(hopBody(parent, 0, { prompt: `one DEAFTERM WRITEFILE:late.txt UNTILFILE:${g1}` }));
    await holding("one");
    const pid = rpcs("turn/start")[1].pid;
    await parent.answer(); // the page answers while the hand-off still runs: the turn's Codex finishes now
    await until(() => parent.of("message").length === 1, "the turn's answer");
    expect(alive(pid)).toBe(false);
    expect(parent.of("files_changed")[0].added).toContain("late.txt");
    await a.done;
  });

  it("11: the turn's background command survives the hand-off; the hand-off's own ends with it", async () => {
    await start();
    const parent = await parentAsking(1, {}, "BACKGROUND");
    await hop(parent, 0, { prompt: "one BACKGROUND" });
    const bg = (w) => rows().find((r) => r.event === "background" && r.prompt.startsWith(w)).child;
    await until(() => !alive(bg("one")), "the hand-off's background command to end");
    expect(alive(bg("CALLTOOL"))).toBe(true);
    await parent.answer();
    await parent.done;
    await until(() => !alive(bg("CALLTOOL")), "the turn's background command to end with the turn");
  });

  it("12: the check after the run is the hand-off's too: a new nested tool file is moved out and said", async () => {
    await start();
    const parent = await parentAsking();
    const h = await hop(parent, 0, { prompt: "one WRITEFILE:sub/.mcp.json" });
    expect(fs.existsSync(path.join(folder, "sub", ".mcp.json"))).toBe(false);
    expect(h.message().content).toContain("moved out of it into the bridge's quarantine folder");
  });

  it("13: every event of the hand-off names its agent, and its answer says which files changed while it ran", async () => {
    await start();
    fs.writeFileSync(path.join(folder, "old.txt"), "x");
    const parent = await parentAsking();
    const h = await hop(parent, 0, { prompt: "one WRITEFILE:made.txt" });
    expect(h.events.length).toBeGreaterThan(3);
    for (const [, data] of h.events) expect(data.agent).toBe("Agent.Tester");
    expect(h.message().filesChanged).toEqual({ added: ["made.txt"], changed: [], removed: [], addedCount: 1, changedCount: 0, removedCount: 0, truncated: false });
    await parent.answer();
    await parent.done;
    expect(parent.message()).not.toHaveProperty("agent");
    expect(parent.message()).not.toHaveProperty("filesChanged");
  });

  // Since 0.10.9 the sentences about downloads, npm.cmd, the temp folder and the test browser hold in Folder AND Full access. A hand-off works in the same sandbox, so it is told the same.
  for (const platform of ["darwin", "linux", "win32"]) {
    for (const access of ["folder", "computer"]) {
      it(`14 (${platform}, ${access}): the hand-off gets the same download, npm.cmd, temp and test-browser sentences as its turn`, async () => {
        await start({ codePlatform: platform, fullAccess: access === "computer", codexSelfTest: { settleMs: 100 } });
        const parent = await parentAsking();
        const h = await hop(parent, 0);
        expect(h.error()).toBeUndefined();
        const [turnText, hopText] = threads().map((t) => t.developerInstructions);
        const expected = {
          [githubArchiveSentence(platform)]: true,
          [libraryUpdateSentence(platform)]: true,
          [WINDOWS_NPM_SENTENCE]: platform === "win32",
          [CODEX_TEMP_SENTENCE]: platform === "linux",
          [CODEX_MAC_TEMP_BROWSER_SENTENCE]: platform === "darwin",
        };
        for (const [sentence, there] of Object.entries(expected)) {
          expect([sentence, turnText.includes(sentence), hopText.includes(sentence)]).toEqual([sentence, there, there]);
        }
      });
    }
  }

  // Windows: the ending of a turn's leftover processes is skipped while another Codex code turn or helper of the bridge runs, and the folder is put in the leftovers record. A stand-in does the
  // ending here (the real one is a PowerShell list): "skipped" while others run, else `answer`.
  const windows = async (answer) => {
    const ends = [];
    await start({
      codePlatform: "win32", codexSelfTest: { settleMs: 100 },
      codexLeftoverEnd: async (since, others) => { const a = others > 0 ? "skipped" : "ended"; ends.push([others, a]); return { answer: answer ?? a, alive: [] }; },
    });
    const parent = await openTurn({ engine: "codex", mode: "code", tools: [spec("run_named_role")], helpers: { coding: "gpt-fake-a" }, prompt: `HELPERFIRST:${HELPERS.coding.agent} CALLTOOL AGENTNAME:Agent.Tester` });
    await until(() => parent.of("tool_request").length === 1, "the hand-off call");
    parent.calls = parent.of("tool_request");
    parent.answer = () => api("/v1/tool-result", { turnId: parent.turnId, id: parent.calls[0].id, result: "ROLE-ANSWER", isError: false });
    return { parent, ends };
  };

  it("15 (win32): after a coder helper of the same turn, a hand-off (and a second one) runs; the turn's own end still makes the ending, and the next turn starts", async () => {
    const { parent, ends } = await windows();
    expect(ends).toEqual([[1, "skipped"]]); // the helper's ending was skipped: the turn was running
    for (const word of ["one", "two"]) {
      const h = await hop(parent, 0, { prompt: word });
      expect(h.error()).toBeUndefined();
      expect(h.message().content).toBe(word);
    }
    expect(ends).toHaveLength(1); // a hand-off makes no ending of its own
    await parent.answer();
    await parent.done;
    expect(ends.at(-1)).toEqual([0, "ended"]);
    const next = await openTurn({ engine: "codex", mode: "code", prompt: "next" });
    await next.done;
    expect(next.message().content).toContain("next");
  });

  it("16 (win32): an ending that FAILED after the coder helper still blocks the hand-off: no Codex is started for it", async () => {
    const { parent } = await windows("failed");
    const before = threads().length;
    const h = await hop(parent, 0);
    expect(h.message()).toBeUndefined();
    expect(h.error().message).toContain(CODEX_LEFTOVERS_WAIT_MSG);
    expect(threads()).toHaveLength(before);
    await parent.answer();
  });
});
