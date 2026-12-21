// @vitest-environment node
// 0.10.6: a hand-off from a Claude code turn works with exactly its turn's local tools, folder, access and approval (never wider);
// a hand-off from any other turn has none. Hermetic: the stand-in `claude` (fake-claude.mjs) records each run's arguments.
// What a hand-off cannot do is as much the subject here as what it can.

import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, CODE_TOOLS, FILES_ONLY_TOOLS, WEB_TOOLS } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { readJsonLines } from "./testJsonLines.mjs";

vi.setConfig({ testTimeout: 60000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const OWN_MODE = "A hand-off takes its folder, access and approval from its turn.";
const BUSY = "Another agent is already working in this folder for this turn. Wait for it to answer.";

let dir;
let bridge;
let base;
let logFile;
let wsReal;
let secret;

/** access: "folder" | "files-only" (a Windows bridge) | "computer" (full access). */
async function start(access = "folder", more = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-hop-code-")));
  logFile = path.join(dir, "claude.log");
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  wsReal = fs.realpathSync.native(ws);
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE,
    allowedOrigins: [APP],
    workDir: path.join(dir, "work"),
    home: dir,
    codeEnvExtraPrefixes: ["FAKE_"],
    codePlatform: access === "files-only" ? "win32" : "darwin",
    workspace: ws,
    ...(access === "computer" ? { fullAccess: true } : {}),
    log: () => {},
    env: { ...process.env, FAKE_CLAUDE_LOG: logFile },
    ...(more.state ? { stateDir: path.join(dir, "state") } : {}),
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
});

const runs = () => readJsonLines(logFile).filter((r) => r.event === "run");
const rows = (event) => readJsonLines(logFile).filter((r) => r.event === event);
const flag = (argv, f) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
const until = async (fn, what = "a condition", ms = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${what}`);
};
const post = async (route, body) => {
  const r = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

const RUN_ROLE = { name: "run_named_role", description: "d", inputSchema: { type: "object", properties: {} } };
const HOP_TOOLS = [{ name: "read_record", description: "d", inputSchema: { type: "object", properties: {} } }];
const PARENT = { system: "You are the GilbPlatform agent.", tools: [RUN_ROLE] };
// The page always names the relayed call that asks for the hand-off (client.ts, runHop: `parentCallId: hop.parentCallId`); the id of the latest tool_request the page saw stands for it here.
let lastCallId = "";
const hopBody = (parentTurnId, extra = {}) => ({ parentTurnId, parentCallId: lastCallId, system: "You are Agent.Outcome.", tools: HOP_TOOLS, prompt: "the task", approvals: 1, ...extra });

/** Plays the page: one turn, answering each tool call with onTool and each question with onApproval (it returns the decision body: { allow, scope? }). */
async function play(body, { onTool = async () => ({ result: "{}", isError: false }), onApproval } = {}) {
  const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...body }) });
  if (res.status !== 200) return { status: res.status, json: await res.json().catch(() => null), events: [], turnId: "" };
  const events = [];
  let turnId = "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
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
      events.push([ev, parsed]);
      if (ev === "start") turnId = parsed.turnId;
      if (ev === "tool_request") {
        lastCallId = parsed.id;
        const r = await onTool(parsed, turnId);
        await post("/v1/tool-result", { turnId, id: parsed.id, ...r });
      }
      if (ev === "approval_request" && onApproval) {
        const d = await onApproval(parsed, turnId);
        await post("/v1/approval", { turnId, id: parsed.id, ...d });
      }
    }
  }
  return { status: 200, events, turnId, message: events.find((e) => e[0] === "message")?.[1], names: events.map((e) => e[0]) };
}

/** A turn left open until `close()`; resolves once its id is known. */
async function openTurn(body) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...body }) });
  const t = { status: res.status, turnId: "", events: [], close: () => ctl.abort(), json: null };
  if (res.status !== 200) {
    t.json = await res.json().catch(() => null);
    return t;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  void (async () => {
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
          t.events.push([ev, JSON.parse(data)]);
          if (ev === "start") t.turnId = JSON.parse(data).turnId;
        }
      }
    } catch {
      /* closed */
    }
  })();
  await until(() => t.turnId, "the turn to start");
  return t;
}

/** Runs one code turn that makes one hand-off call; `hop(parentTurnId)` is the page's reaction. Returns the parent's result and what the hop function returned. */
async function codeParentWithHop(parentExtra, hop) {
  let hopResult;
  const parent = await play({ ...PARENT, mode: "code", prompt: "CALLTOOL", ...parentExtra }, {
    onTool: async (_req, turnId) => {
      hopResult = await hop(turnId);
      return { result: JSON.stringify({ ok: true }), isError: false };
    },
  });
  return { parent, hopResult };
}

describe("a hand-off of a code turn gets exactly its turn's local capability", () => {
  it("1: folder mode: the same tools, settings, permission tool and folder; its own prompt and its own MCP server", async () => {
    await start("folder");
    const { parent, hopResult } = await codeParentWithHop({}, (id) => play(hopBody(id)));
    expect(parent.status).toBe(200);
    expect(hopResult.status).toBe(200);
    expect(hopResult.message).toMatchObject({ content: "echo: the task" });
    const [p, h] = runs();
    expect(runs()).toHaveLength(2);
    expect(flag(h.argv, "--tools")).toBe([...CODE_TOOLS, ...WEB_TOOLS].join(","));
    expect(flag(h.argv, "--tools")).toBe(flag(p.argv, "--tools"));
    expect(flag(h.argv, "--settings")).toBe(flag(p.argv, "--settings"));
    expect(flag(h.argv, "--permission-mode")).toBe("acceptEdits");
    expect(flag(h.argv, "--permission-prompt-tool")).toBe("mcp__gilb__bridge_approve");
    expect(flag(h.argv, "--allowedTools")).toBe("mcp__gilb");
    for (const f of ["--restricted", "--strict-mcp-config", "--disable-slash-commands"]) expect(h.argv).toContain(f);
    expect(flag(h.argv, "--system-prompt")).toBe("You are Agent.Outcome.");
    expect(flag(p.argv, "--system-prompt")).toBe("You are the GilbPlatform agent.");
    expect(flag(h.argv, "--append-system-prompt")).toBe(flag(p.argv, "--append-system-prompt"));
    expect(flag(h.argv, "--mcp-config")).not.toBe(flag(p.argv, "--mcp-config"));
    expect(h.argv).not.toContain("--agents");
    expect(h.argv).not.toContain("--resume");
    expect(fs.realpathSync.native(h.cwd)).toBe(wsReal);
    expect(h.cwd).toBe(p.cwd);
  });

  const MODES = [
    { name: "files-only (a Windows bridge)", access: "files-only", tools: [...FILES_ONLY_TOOLS, ...WEB_TOOLS].join(","), mode: "acceptEdits" },
    { name: "a project folder", access: "folder", project: true, tools: [...CODE_TOOLS, ...WEB_TOOLS].join(","), mode: "acceptEdits" },
    { name: "the computer, session approval", access: "computer", tools: undefined, mode: "acceptEdits" },
    { name: "the computer, each-write approval", access: "computer", approval: "each-write", tools: undefined, mode: "manual" },
    { name: "a folder, each-write approval", access: "folder", approval: "each-write", tools: [...CODE_TOOLS, ...WEB_TOOLS].join(","), mode: "manual" },
  ];
  for (const m of MODES) {
    it(`2: ${m.name}: the hand-off's tools, settings, permission mode and folder are the turn's`, async () => {
      await start(m.access);
      if (m.project) expect((await post("/v1/projects/create", { name: "proj" })).status).toBe(200);
      const { hopResult } = await codeParentWithHop({ ...(m.project ? { project: "proj" } : {}), ...(m.approval ? { approval: m.approval } : {}) }, (id) => play(hopBody(id)));
      expect(hopResult.status).toBe(200);
      const [p, h] = runs();
      expect(flag(h.argv, "--tools")).toBe(m.tools);
      expect(flag(h.argv, "--tools")).toBe(flag(p.argv, "--tools"));
      expect(flag(h.argv, "--settings")).toBe(flag(p.argv, "--settings"));
      expect(flag(h.argv, "--permission-mode")).toBe(m.mode);
      expect(flag(h.argv, "--permission-prompt-tool")).toBe("mcp__gilb__bridge_approve");
      expect(h.cwd).toBe(p.cwd);
      expect(fs.realpathSync.native(h.cwd)).toBe(m.project ? path.join(wsReal, "proj") : wsReal);
      if (m.access === "computer") {
        // The person's own Claude Code prompt stays; the agent's standing is appended (as for the turn itself).
        expect(flag(h.argv, "--append-system-prompt")).toContain("You are Agent.Outcome.");
        expect(flag(p.argv, "--append-system-prompt")).toContain("You are the GilbPlatform agent.");
      } else {
        expect(flag(h.argv, "--system-prompt")).toBe("You are Agent.Outcome.");
        expect(flag(h.argv, "--append-system-prompt")).toBe(flag(p.argv, "--append-system-prompt"));
      }
    });
  }

  it("3: a hand-off of a chat turn has no local tools, even when it says approvals: 1", async () => {
    await start("folder");
    let hopResult;
    await play({ ...PARENT, prompt: "CALLTOOL" }, { onTool: async (_r, id) => ((hopResult = await play(hopBody(id))), { result: "{}", isError: false }) });
    expect(hopResult.status).toBe(200);
    const h = runs()[1];
    expect(flag(h.argv, "--tools")).toBe("");
    expect(flag(h.argv, "--permission-mode")).toBe("dontAsk");
    expect(h.argv).not.toContain("--permission-prompt-tool");
    expect(h.cwd).not.toBe(wsReal);
  });

  it("4: a hand-off of a code turn that does not say approvals: 1 stays as it was (no tools); a wrong approvals value is a 400", async () => {
    await start("folder");
    const { hopResult } = await codeParentWithHop({}, async (id) => {
      const plain = await play(hopBody(id, { approvals: undefined }));
      const bad = await play(hopBody(id, { approvals: 2 }));
      const bad2 = await play(hopBody(id, { approvals: true }));
      return { plain, bad, bad2 };
    });
    expect(hopResult.plain.status).toBe(200);
    const h = runs()[1];
    expect(flag(h.argv, "--tools")).toBe("");
    expect(flag(h.argv, "--permission-mode")).toBe("dontAsk");
    expect(h.argv).not.toContain("--permission-prompt-tool");
    for (const b of [hopResult.bad, hopResult.bad2]) expect([b.status, b.json]).toEqual([400, { error: "approvals is not valid." }]);
    expect(runs()).toHaveLength(2);
  });

  it("5: a hand-off body cannot name its own mode, project, approval or access, and starts nothing", async () => {
    await start("folder");
    expect((await post("/v1/projects/create", { name: "proj" })).status).toBe(200);
    const { hopResult } = await codeParentWithHop({ project: "proj" }, async (id) => {
      const out = {};
      out.mode = await play(hopBody(id, { mode: "code" }));
      out.project = await play(hopBody(id, { project: "proj" }));
      out.approval = await play(hopBody(id, { approval: "session" }));
      out.eachWrite = await play(hopBody(id, { approval: "each-write" }));
      out.access = await play(hopBody(id, { access: "computer" }));
      out.chatMode = await play(hopBody("0123456789abcdef", { mode: "code" })); // a turn that is not there: the same sentence first
      return out;
    });
    expect([hopResult.mode.status, hopResult.mode.json]).toEqual([400, { error: "A hand-off cannot be a code turn." }]);
    expect([hopResult.chatMode.status, hopResult.chatMode.json]).toEqual([400, { error: "A hand-off cannot be a code turn." }]);
    for (const k of ["project", "approval", "eachWrite", "access"]) expect([k, hopResult[k].status, hopResult[k].json]).toEqual([k, 400, { error: OWN_MODE }]);
    expect(runs()).toHaveLength(1); // only the turn itself ran
  });

  it("6: a hand-off of a code turn cannot hand off again", async () => {
    await start("folder");
    let grand;
    const { hopResult } = await codeParentWithHop({}, (id) => play(hopBody(id, { prompt: "CALLTOOL inner" }), {
      onTool: async (_r, hopId) => {
        grand = await play(hopBody(hopId));
        return { result: "{}", isError: false };
      },
    }));
    expect(hopResult.status).toBe(200);
    expect([grand.status, grand.json]).toEqual([400, { error: "A hand-off cannot hand off again." }]);
    expect(runs()).toHaveLength(2);
  });

  it("7: one code hand-off at a time for a turn (429 CodeTurnRunning); a hand-off of a chat turn is not held up", async () => {
    await start("folder");
    let second;
    let third;
    await codeParentWithHop({}, async (id) => {
      const a = await openTurn(hopBody(id, { prompt: "WAITFOREVER a" }));
      await until(() => runs().length === 2, "the first code hand-off to run");
      second = await play(hopBody(id, { prompt: "second" }));
      expect(runs()).toHaveLength(2);
      a.close(); // the page leaves: the bridge stops it, and the place is free again
      await until(async () => (third = await play(hopBody(id, { prompt: "third" }))).status === 200, "a place to be free");
      return null;
    });
    expect(second.status).toBe(429);
    expect(second.json).toMatchObject({ error: BUSY, code: "CodeTurnRunning", ownTurn: false });
    expect(third.message).toMatchObject({ content: "echo: third" });
    // A chat parent: two hand-offs at once, as always.
    let two;
    await play({ ...PARENT, prompt: "CALLTOOL" }, {
      onTool: async (_r, id) => {
        const a = await openTurn(hopBody(id, { prompt: "WAITFOREVER chat-a" }));
        two = await play(hopBody(id, { prompt: "chat-b" }));
        a.close();
        return { result: "{}", isError: false };
      },
    });
    expect(two.status).toBe(200);
  });

  it("8: the hand-off does not snapshot or save the folder; the turn's own report holds what the hand-off wrote, and its child is counted for the turn's save", async () => {
    await start("folder");
    const wf = Buffer.from(JSON.stringify([{ p: "by-the-hand-off.txt", c: "x" }])).toString("base64");
    const { parent, hopResult } = await codeParentWithHop({}, (id) => play(hopBody(id, { prompt: `WRITEFILES:${wf}` })));
    expect(fs.existsSync(path.join(wsReal, "by-the-hand-off.txt"))).toBe(true);
    for (const n of ["files_changed", "git_saved", "git_error", "git_push_queued"]) expect(hopResult.names).not.toContain(n);
    const fc = parent.events.find((e) => e[0] === "files_changed")?.[1];
    expect(fc.added).toContain("by-the-hand-off.txt");
    // That the turn's save waits for the hand-off's child is proved by behaviour in test 17 (the hand-off's pid is dead when git_saved arrives).
  });

  it("9: the person's WebFetch grant for the rest of a turn is not carried to a hand-off, nor from one hand-off to the next", async () => {
    await start("folder");
    const asked = [];
    const { hopResult } = await codeParentWithHop({}, async (id) => {
      const decide = async (req) => (asked.push(req), { allow: true, scope: "turn" });
      const a = await play(hopBody(id, { prompt: "ASKWEB one" }), { onApproval: decide });
      const b = await play(hopBody(id, { prompt: "ASKWEB two" }), { onApproval: decide });
      return { a, b };
    });
    expect(hopResult.a.status).toBe(200);
    expect(hopResult.b.status).toBe(200);
    expect(asked).toHaveLength(2); // the second hand-off was asked again, in spite of the first one's "for the rest of the turn"
    expect(rows("approve").map((r) => r.decision.behavior)).toEqual(["allow", "allow"]);
  });

  it("10: the hello says handoffLocalTools: true (paired), and the unpaired hello is as it was", async () => {
    await start("folder");
    const paired = await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    expect(paired.handoffLocalTools).toBe(true);
    const unpaired = await (await fetch(`${base}/v1/hello`)).json();
    expect(unpaired).not.toHaveProperty("handoffLocalTools");
  });

  it("11: delegateCoding on a hand-off of a code turn is refused with its own sentence, and helpers stay refused", async () => {
    await start("folder");
    const { hopResult } = await codeParentWithHop({}, async (id) => ({
      delegate: await play(hopBody(id, { delegateCoding: true })),
      helpers: await play(hopBody(id, { helpers: { coding: "opus" } })),
    }));
    expect([hopResult.delegate.status, hopResult.delegate.json]).toEqual([400, { error: "A hand-off has no helper agents, so it cannot delegate coding." }]);
    expect([hopResult.helpers.status, hopResult.helpers.json]).toEqual([400, { error: "Helpers are only for chat and code turns." }]);
    expect(runs()).toHaveLength(1);
  });

  it("12: a question of a code hand-off (each-write) reaches the page on the hand-off's own stream, and the page's answer settles it", async () => {
    await start("folder");
    const asked = [];
    const { hopResult } = await codeParentWithHop({ approval: "each-write" }, (id) => play(hopBody(id, { prompt: "ASKWRITE" }), {
      onApproval: async (req, hopId) => {
        asked.push({ req, hopId });
        return { allow: true };
      },
    }));
    expect(hopResult.status).toBe(200);
    expect(asked).toHaveLength(1);
    expect(asked[0].req).toMatchObject({ tool: "Write" });
    expect(asked[0].hopId).toBe(hopResult.turnId);
    expect(hopResult.names).toContain("approval_request");
    expect(hopResult.names).toContain("approval_done");
    expect(rows("approve")[0].decision.behavior).toBe("allow");
    // and a "no" is a deny
  });

  it("12b: the page's 'no' to a code hand-off's question is a deny", async () => {
    await start("folder");
    const { hopResult } = await codeParentWithHop({ approval: "each-write" }, (id) => play(hopBody(id, { prompt: "ASKWRITE" }), { onApproval: async () => ({ allow: false }) }));
    expect(hopResult.status).toBe(200);
    expect(rows("approve")[0].decision.behavior).toBe("deny");
  });
});

// Batch 5 (the independent tester's findings).
const GONE = "This hand-off can no longer run here: the turn that asked for it is not waiting for it.";
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gitOn = async () => expect((await post("/v1/git/sync", { sync: true })).status).toBe(200);

describe("a code hand-off is admitted only while its turn's own claude waits for it", () => {
  it("13 (F1): a hand-off of a code turn that says approvals: 1 but names no waiting call is refused with 409, and nothing starts", async () => {
    await start("folder");
    const { hopResult } = await codeParentWithHop({}, async (id) => ({
      none: await play(hopBody(id, { parentCallId: undefined })),
      empty: await play(hopBody(id, { parentCallId: "" })),
      wrong: await play(hopBody(id, { parentCallId: "00000000" })),
      number: await play(hopBody(id, { parentCallId: 7 })),
    }));
    for (const k of ["none", "empty", "wrong", "number"]) expect([k, hopResult[k].status]).toEqual([k, 409]);
    expect(hopResult.none.json).toEqual({ error: GONE });
    expect(runs()).toHaveLength(1);
  });

  it("14 (F1): with git save on and 400 files in the folder, hand-offs posted every 3 ms around the turn's save never start (none is admitted after its claude is gone)", async () => {
    await start("folder", { state: true });
    await gitOn();
    for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(wsReal, `f${i}.txt`), `file ${i}\n`);
    let stop = false;
    const seen = [];
    let poller = Promise.resolve();
    const parent = await play({ ...PARENT, mode: "code", prompt: "CALLTOOL" }, {
      onTool: async (_req, turnId) => {
        poller = (async () => {
          while (!stop) {
            seen.push((await post("/v1/turn", hopBody(turnId, { parentCallId: undefined, prompt: "late" }))).status);
            await new Promise((r) => setTimeout(r, 3));
          }
        })();
        await new Promise((r) => setTimeout(r, 100));
        return { result: "{}", isError: false };
      },
    });
    stop = true;
    await poller;
    expect(parent.status).toBe(200);
    expect(seen.filter((s) => s === 200)).toEqual([]);
    expect(seen.length).toBeGreaterThan(4);
    expect(runs().filter((r) => r.prompt === "late")).toEqual([]);
  });

  it("15 (F1): the page's real call (a valid parentCallId, while the turn's claude waits) still starts the hand-off", async () => {
    await start("folder");
    const { hopResult } = await codeParentWithHop({}, (id) => play(hopBody(id)));
    expect(hopResult.status).toBe(200);
  });
});

describe("a code hand-off keeps its place until its process is gone", () => {
  it("16 (F2): a second hand-off is not admitted while the first one's claude (that ignores SIGTERM for 3 s) still runs", async () => {
    await start("folder");
    let second;
    let firstPid = 0;
    let aliveWhenAdmitted = null;
    await codeParentWithHop({}, async (id) => {
      const a = await openTurn(hopBody(id, { prompt: "WAITFOREVER IGNORETERM a" }));
      await until(() => runs().length === 2, "the first code hand-off to run");
      firstPid = runs()[1].pid;
      a.close();
      await until(async () => {
        const r = await play(hopBody(id, { prompt: "second" }));
        if (r.status === 200) {
          second = r;
          aliveWhenAdmitted = alive(firstPid);
          return true;
        }
        expect(r.status).toBe(429);
        return false;
      }, "the place to be free", 30000);
      return null;
    });
    expect(second.message).toMatchObject({ content: "echo: second" });
    expect(aliveWhenAdmitted).toBe(false);
  });

  it("16b (F2): a hand-off that never starts its claude (spawn fails) gives its place back", async () => {
    await start("folder");
    const { hopResult } = await codeParentWithHop({}, async (id) => {
      const a = await play(hopBody(id, { prompt: "EXITNOW" }));
      const b = await play(hopBody(id, { prompt: "after" }));
      return { a, b };
    });
    expect(hopResult.b.status).toBe(200);
  });
});

describe("the turn's save waits for the hand-off's process (behaviour)", () => {
  it("17 (F5): cancel the turn while a hand-off ignores SIGTERM: the hand-off's pid is dead when git_saved arrives", async () => {
    await start("folder", { state: true });
    await gitOn();
    let hop;
    const t = await openTurn({ ...PARENT, mode: "code", prompt: "CALLTOOL" });
    // The page answers the turn's call by starting a hand-off that waits; the file is written while it runs, so the turn has a change to save.
    await until(() => t.events.some((e) => e[0] === "tool_request"), "the turn's call");
    const call = t.events.find((e) => e[0] === "tool_request")[1];
    hop = await openTurn(hopBody(t.turnId, { parentCallId: call.id, prompt: "WAITFOREVER IGNORETERM h" }));
    await until(() => runs().length === 2, "the hand-off to run");
    const hopPid = runs()[1].pid;
    fs.writeFileSync(path.join(wsReal, "changed-while-it-ran.txt"), "x\n");
    expect((await post("/v1/turn/cancel", { turnId: t.turnId })).status).toBe(200);
    let aliveAtSave = null;
    await until(() => {
      if (aliveAtSave === null && t.events.some((e) => e[0] === "git_saved" || e[0] === "git_error")) aliveAtSave = alive(hopPid);
      return aliveAtSave !== null;
    }, "git_saved", 40000);
    hop.close();
    t.close();
    expect(t.events.map((e) => e[0])).toContain("git_saved");
    expect(aliveAtSave).toBe(false);
  });
});
