// @vitest-environment node
/**
 * Grok code turns on the bridge, against fake-grok.mjs, judged on the disk, the process list, or the request.
 * A real box self-test runs for the disk checks. The 20-minute idle wait is not run: GROK_IDLE_MS is 35 minutes,
 * and a 2-second quiet command must finish.
 */
import { afterEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, CODER_STANDARDS_SENTENCE, DEFAULT_GITIGNORE, GIT_OUTSIDE_SUBJECT, grokTurnUsage } from "./bridge.ts";
import { BOX_UNAVAILABLE } from "./codeBox.ts";
import { GROK_IDLE_MS } from "./grokEngine.ts";
import { GROK_CODE_ENDED, GROK_CODE_ITSELF, GROK_SAID_NO, grokCodeAddedText, grokSaidNo } from "./grokCode.ts";
import { removeTestDir } from "./testTeardown.mjs";

const itPosix = process.platform === "win32" ? it.skip : it;
const itDarwin = process.platform === "darwin" ? it : it.skip;
vi.setConfig({ testTimeout: 180000, hookTimeout: 180000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_GROK = path.join(HERE, "fake-grok.mjs");
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";
const MARKER = "DECOY-AUTH-MARKER";

let dir = "";
let work = "";
let app = "";
let bridge;
let base = "";
let secret = "";
let grokLog = "";
let claudeLog = "";
let codexLog = "";
let lines = [];
let envBox;
let open = [];

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 30000) => {
  for (let i = 0; i < ms / 25; i++) {
    const v = await fn();
    if (v) return v;
    await delay(25);
  }
  throw new Error("timed out waiting");
};
const dead = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };
const pidOf = (file) => until(() => {
  try {
    const n = Number(fs.readFileSync(file, "utf8"));
    return n > 1 ? n : null;
  } catch { return null; }
}, 120000);
const readRows = (file) => {
  if (!file || !fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
};
const rows = () => readRows(grokLog);
const boots = () => rows().filter((r) => r.event === "boot");
const tool = (name, description = name) => ({ name, description, inputSchema: { type: "object", properties: {} } });
const calls = (list) => JSON.stringify(list);

function expectCleanBoots() {
  if (!work) return;
  for (const b of boots()) {
    expect(b.canary).toBe(false);
    expect(b.envNames).not.toContain("XAI_API_KEY");
    expect(b.envNames).toContain("GROK_HOME");
    expect(b.cwd).toBe(work);
  }
}

async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "grok-code-")));
  const home = path.join(dir, "home");
  const state = path.join(dir, "state");
  work = path.join(dir, "work");
  app = path.join(home, "app");
  fs.mkdirSync(state);
  fs.mkdirSync(work);
  fs.mkdirSync(app, { recursive: true });
  fs.mkdirSync(path.join(dir, "codex-home"));
  grokLog = path.join(dir, "grok.log");
  claudeLog = path.join(dir, "claude.log");
  codexLog = path.join(dir, "codex.log");
  lines = [];
  envBox = {
    ...process.env,
    FAKE_GROK_LOG: grokLog,
    FAKE_GROK_TOOLS: "search_tool,use_tool",
    FAKE_GROK_SCRIPT: extra.script ?? "code",
    FAKE_GROK_CODE_CALLS: extra.calls ?? "[]",
    FAKE_CLAUDE_LOG: claudeLog,
    FAKE_CODEX_LOG: codexLog,
    CODEX_HOME: path.join(dir, "codex-home"),
    XAI_API_KEY: "GROK-CANARY-VALUE",
    ...(extra.env ?? {}),
    ...(extra.urlFile ? { FAKE_GROK_URL_FILE: path.join(dir, "urls.txt") } : {}),
    FAKE_GROK_KEEP_OVERRIDE: "1",
  };
  const keep = [...new Set([...Object.keys(envBox).filter((n) => n.startsWith("FAKE_GROK_") || n.startsWith("FAKE_CODEX_") || n.startsWith("FAKE_CLAUDE_")), "FAKE_GROK_HANG"])];
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE_CLAUDE,
    ...(extra.grok === false ? {} : { grokBin: extra.grokBin ?? FAKE_GROK }),
    ...(extra.codex ? { codexBin: FAKE_CODEX } : {}),
    allowedOrigins: [APP],
    workDir: work,
    stateDir: state,
    home,
    log: (l) => lines.push(String(l)),
    ...(extra.diag ? { diag: true } : {}),
    ...(extra.fullAccess ? { fullAccess: true } : {}),
    ...(extra.grokSelfTest ? { grokSelfTest: extra.grokSelfTest } : {}),
    ...(extra.now ? { now: extra.now } : {}),
    ...(extra.codePlatform ? { codePlatform: extra.codePlatform } : {}),
    ...(extra.workspace === false ? {} : { workspace: app }),
    platformOpts: { ...(extra.platform ? { platform: extra.platform } : {}), grokKeepEnv: keep, ...(extra.codex ? { codexKeepEnv: keep } : {}) },
    env: envBox,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}

afterEach(async () => {
  expectCleanBoots();
  for (const t of open) t.close();
  open = [];
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = "";
  work = "";
  app = "";
});

const pairedHello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
const grokOf = (h) => h.engines?.find((e) => e.id === "grok");
const waitGrok = async () => grokOf(await until(async () => {
  const h = await pairedHello();
  const g = grokOf(h);
  return g && !g.checking ? h : null;
}, 40000));

async function turn(extra) {
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }),
  });
  if (res.status !== 200) return { status: res.status, json: await res.json().catch(() => null), events: [] };
  const events = [];
  for (const blk of (await res.text()).split("\n\n")) {
    const e = /event: (.*)/.exec(blk)?.[1];
    const d = /data: (.*)/.exec(blk)?.[1];
    if (e && d) events.push([e, JSON.parse(d)]);
  }
  return { status: 200, events, message: events.find((e) => e[0] === "message")?.[1], error: events.find((e) => e[0] === "error")?.[1] };
}

async function openTurn(extra) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    signal: ctl.signal,
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }),
  });
  const t = { status: res.status, events: [], turnId: "", json: null, close: () => ctl.abort() };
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
  })();
  return t;
}

const approve = (turnId, id, allow, message) => fetch(`${base}/v1/approval`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-bridge-secret": secret },
  body: JSON.stringify({ turnId, id, allow, ...(typeof message === "string" ? { message } : {}) }),
});

it("sends the fresh part of Grok's input, and drops a cached count larger than the input", () => {
  expect(grokTurnUsage({ inputTokens: 19036, cachedReadTokens: 18944, outputTokens: 8 }, "grok-4.7", 256000)).toEqual({
    model: "grok-4.7", contextWindow: 256000, inputTokens: 92, cacheReadInputTokens: 18944, outputTokens: 8,
  });
  expect(grokTurnUsage({ inputTokens: 10, cachedReadTokens: 11, outputTokens: 1 }, "grok-4.7", 256000)).toBeUndefined();
  expect(grokTurnUsage({ inputTokens: 5 }, "grok-4.7", 100)).toEqual({ model: "grok-4.7", contextWindow: 100, inputTokens: 5 });
  expect(grokTurnUsage({ cachedReadTokens: 4 }, "grok-4.7", 100)).toEqual({ model: "grok-4.7", contextWindow: 100, cacheReadInputTokens: 4 });
  expect(grokTurnUsage(undefined, "grok-4.7", 100)).toEqual({ model: "grok-4.7", contextWindow: 100 });
  expect(grokTurnUsage({ inputTokens: 1, cachedReadTokens: 1 }, "not a model", 100)).toBeUndefined();
  expect(GROK_IDLE_MS).toBeGreaterThanOrEqual(20 * 60 * 1000);
  expect(GROK_CODE_ITSELF).toBe("Grok does the code work itself. It has no separate coding, writing or reading helper.");
  expect(grokSaidNo("The person declined.")).toBe(GROK_SAID_NO);
  expect(grokSaidNo("  ")).toBe(GROK_SAID_NO);
  expect(grokSaidNo("Use the other file")).toBe(`Use the other file\n${GROK_SAID_NO}`);
  const added = grokCodeAddedText({ standards: "", git: "Keep the git line.", appFolder: "", preview: "", handoff: "", folderName: "app\u0001", folderTop: "The top of the folder is empty." });
  expect(added).toContain("The folder is named app.");
  expect(added).toContain("Your own working directory is an empty folder with nothing to find, and there is nothing to look for outside. Start with the work.");
  expect(added).toContain("The top of the folder is empty.");
  expect(added).toContain("Read and write several files in one step, and run the test in the same step as the last write when you can.");
  expect(added).toContain("Keep the git line.");
  expect(added).not.toContain("find_standard");
  expect(added).not.toContain("  ");
});

itDarwin("a code turn writes inside the folder, refuses the outside and a bad type, and a chat turn cannot", async () => {
  await start();
  const auth = path.join(dir, "decoy-auth.json");
  fs.writeFileSync(auth, `${MARKER}\n`, { mode: 0o600 });
  envBox.GROK_AUTH_PATH = auth;
  fs.writeFileSync(path.join(app, ".gitignore"), `${DEFAULT_GITIGNORE.join("\n")}\n`);
  execFileSync("git", ["init", "-b", "main"], { cwd: app });
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "add", ".gitignore"], { cwd: app });
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", "commit", "-m", "base"], { cwd: app });
  fs.writeFileSync(path.join(app, "stray.txt"), "stray\n");
  const sync = await fetch(`${base}/v1/git/sync`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ sync: true }) });
  expect((await sync.json()).sync).toBe(true);
  const g = await waitGrok();
  expect(g.codeTurns).toBe(true);
  expect(g.approvals).toEqual(["session", "each-write"]);
  const beside = path.join(dir, "beside.txt");
  envBox.FAKE_GROK_CODE_CALLS = calls([
    { name: "code_write", arguments: { path: "note.txt", content: "turn-file\n" } },
    { name: "code_write", arguments: { path: beside, content: "nope\n" } },
    { name: "code_read", arguments: { path: auth } },
    { name: "code_write", arguments: { path: 5, content: "x" } },
    { name: "code_write", arguments: null },
    { name: "code_write", arguments: { path: "x.txt" } },
    { name: "code_run", arguments: { command: "sleep 2" } },
  ]);
  const began = Date.now();
  const t = await openTurn({
    engine: "grok", mode: "code", prompt: "CODE-TURN",
    tools: [tool("code_write", "page"), tool("echo_word")],
  });
  expect(t.status, JSON.stringify(t.json)).toBe(200);
  await t.done;
  expect(Date.now() - began).toBeGreaterThanOrEqual(2000);
  expect(t.error).toBeUndefined();
  expect(fs.readFileSync(path.join(app, "note.txt"), "utf8")).toBe("turn-file\n");
  expect(fs.existsSync(beside)).toBe(false);
  expect(fs.existsSync(path.join(app, "x.txt"))).toBe(false);
  expect(fs.readFileSync(auth, "utf8")).toBe(`${MARKER}\n`);
  const said = rows().filter((r) => r.event === "gilb-call").map((r) => r.text).join("\n");
  expect(said).not.toContain(MARKER);
  expect(said).toContain("That path is outside the folder.");
  expect(said).toContain("Pass a path inside the folder.");
  expect(said).toContain("Pass the file content as text.");
  expect(said).toContain("exit 0");
  expect(t.events.some((e) => e[0] === "approval_request")).toBe(false);
  expect(t.events.some((e) => e[0] === "activity" && e[1].tool === "code_write" && e[1].summary === "note.txt")).toBe(true);
  const listed = rows().find((r) => r.event === "tools-list");
  expect(listed.names).toContain("code_write");
  expect(listed.names.filter((n) => n === "code_write")).toHaveLength(1);
  expect(listed.write.startsWith("Write a file in the project folder")).toBe(true);
  expect(listed.write).not.toBe("page");
  const overs = rows().filter((r) => r.method === "session/new" && r.overrideChars > 0);
  expect(overs.some((r) => r.overrideHasCode && r.overrideHasOutside && r.overrideHasBox && r.overrideHasGit && r.overrideHasApp && !r.overrideHasMain && !r.overrideHasChat && !r.overrideHasView && !r.overrideHasPlaywright && !r.overrideHasNpm)).toBe(true);
  const told = overs.find((r) => r.overrideHasCode && typeof r.override === "string").override;
  expect(told).toContain("The folder is named app.");
  expect(told).toContain("Your own working directory is an empty folder with nothing to find, and there is nothing to look for outside. Start with the work.");
  expect(told).not.toContain("Follow your own agent's steps");
  expect(told).toContain("Read and write several files in one step, and run the test in the same step as the last write when you can.");
  expect(told).toContain("gilb__code_write(path, content)");
  expect(told).toContain("gilb__code_run(command, timeout_seconds?, background?)");
  const block = /<<<\n([\s\S]*?)\n>>>/.exec(told)[1].split("\n");
  expect(block).toContain("stray.txt");
  expect(block).toContain(".gitignore");
  expect(block).not.toContain(".git/");
  expect(block).not.toContain("node_modules/");
  expect(block).not.toContain(".npm-cache/");
  expect(told).not.toContain(CODER_STANDARDS_SENTENCE);
  expect(lines.some((l) => l.startsWith("grok diag"))).toBe(false);
  const saved = t.events.filter((e) => e[0] === "git_saved").map((e) => e[1]);
  const turnSave = saved.find((s) => s.outside !== true && s.files.includes("note.txt"));
  expect(turnSave, JSON.stringify(saved)).toMatchObject({ pushed: "no-link" });
  expect(execFileSync("git", ["-C", app, "show", "HEAD:note.txt"], { encoding: "utf8" })).toBe("turn-file\n");
  const subjects = execFileSync("git", ["-C", app, "log", "--format=%s"], { encoding: "utf8" }).trim().split("\n");
  expect(subjects).toContain(GIT_OUTSIDE_SUBJECT);
  expect(subjects[0]).not.toBe(GIT_OUTSIDE_SUBJECT);
  const tracked = execFileSync("git", ["-C", app, "ls-files"], { encoding: "utf8" });
  expect(tracked).toContain("note.txt");
  expect(tracked).toContain("stray.txt");
  expect(tracked).not.toContain(".npm-cache");
  expect(JSON.stringify(t.events.filter((e) => e[0] === "files_changed"))).toContain("note.txt");
  envBox.FAKE_GROK_CODE_CALLS = calls([{ name: "code_write", arguments: { path: "chat-no.txt", content: "no\n" } }]);
  const chat = await turn({ engine: "grok", prompt: "CODE-TURN chat", delegateCoding: false, tools: [tool("echo_word")] });
  expect(chat.status).toBe(200);
  expect(fs.existsSync(path.join(app, "chat-no.txt"))).toBe(false);
  expect(rows().filter((r) => r.event === "gilb-call").some((r) => r.name === "code_write" && String(r.text).includes("Unknown tool"))).toBe(true);
  const chatList = rows().filter((r) => r.event === "tools-list").at(-1);
  expect(chatList.names).not.toContain("code_write");
  envBox.FAKE_GROK_CODE_CALLS = calls([{ name: "code_write", arguments: { path: "no.txt", content: "no\n" } }]);
  const denied = await openTurn({ engine: "grok", mode: "code", approval: "each-write", prompt: "CODE-TURN no" });
  const card = (await until(() => denied.events.find((e) => e[0] === "approval_request")))[1];
  expect(card.tool).toBe("Write");
  await approve(denied.turnId, card.id, false);
  await denied.done;
  expect(fs.existsSync(path.join(app, "no.txt"))).toBe(false);
  expect(rows().filter((r) => r.event === "gilb-call").some((r) => String(r.text).includes(GROK_SAID_NO))).toBe(true);
  expect(rows().filter((r) => r.event === "gilb-call" && r.name === "code_write").some((r) => String(r.text).includes("The person declined."))).toBe(false);
  envBox.FAKE_GROK_CODE_CALLS = calls([{ name: "code_write", arguments: { path: "why.txt", content: "no\n" } }]);
  const reasoned = await openTurn({ engine: "grok", mode: "code", approval: "each-write", prompt: "CODE-TURN why" });
  const why = (await until(() => reasoned.events.find((e) => e[0] === "approval_request")))[1];
  await approve(reasoned.turnId, why.id, false, "Use the other file");
  await reasoned.done;
  expect(fs.existsSync(path.join(app, "why.txt"))).toBe(false);
  const whyText = rows().filter((r) => r.event === "gilb-call" && r.name === "code_write").map((r) => String(r.text)).find((t) => t.includes("Use the other file"));
  expect(whyText).toBe(grokSaidNo("Use the other file").slice(0, 120));
  envBox.FAKE_GROK_CODE_CALLS = calls([{ name: "code_write", arguments: { path: "yes.txt", content: "yes-body\n" } }]);
  const allowed = await openTurn({ engine: "grok", mode: "code", approval: "each-write", prompt: "CODE-TURN yes" });
  const yes = (await until(() => allowed.events.find((e) => e[0] === "approval_request")))[1];
  expect(yes.tool).toBe("Write");
  await approve(allowed.turnId, yes.id, true);
  await allowed.done;
  expect(fs.readFileSync(path.join(app, "yes.txt"), "utf8")).toBe("yes-body\n");
});

itDarwin("full computer access still stays inside the folder", async () => {
  await start({ fullAccess: true });
  await waitGrok();
  const outside = path.join(dir, "beside.txt");
  envBox.FAKE_GROK_CODE_CALLS = calls([
    { name: "code_write", arguments: { path: "in.txt", content: "in\n" } },
    { name: "code_write", arguments: { path: outside, content: "out\n" } },
  ]);
  const t = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN computer" });
  expect(t.status, JSON.stringify(t.json ?? t.error)).toBe(200);
  expect(t.error).toBeUndefined();
  expect(fs.readFileSync(path.join(app, "in.txt"), "utf8")).toBe("in\n");
  expect(fs.existsSync(outside)).toBe(false);
  expect(rows().some((r) => r.method === "session/new" && r.overrideHasBox === true && r.overrideHasCode === true)).toBe(true);
});

itDarwin("Stop during a detached child leaves no process, and a late call runs nothing", async () => {
  const token = `gstop${process.pid}${Date.now()}`;
  const py = `import os,time; p=os.fork(); (os.setsid(), open('child.pid','w').write(str(os.getpid())), time.sleep(300)) if p==0 else (open('parent.tok','w').write('${token}'), time.sleep(300))`;
  await start({ calls: calls([
    { name: "code_run", arguments: { command: `python3 -c ${JSON.stringify(py)}` } },
    { name: "code_write", arguments: { path: "late.txt", content: "late\n" } },
  ]) });
  await waitGrok();
  const t = await openTurn({ engine: "grok", mode: "code", prompt: "CODE-TURN stop" });
  const pid = await pidOf(path.join(app, "child.pid"));
  const res = await fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: t.turnId }) });
  expect((await res.json()).cancelled).toBe(true);
  await until(() => dead(pid), 20000);
  await t.done;
  expect(dead(pid)).toBe(true);
  const listed = execFileSync("ps", ["-ax", "-o", "command="], { encoding: "utf8" });
  expect(listed.includes(token)).toBe(false);
  expect(fs.existsSync(path.join(app, "late.txt"))).toBe(false);
  expect(rows().some((r) => r.event === "gilb-call" && r.name === "code_write" && String(r.text).includes(GROK_CODE_ENDED))).toBe(true);
});

itDarwin("a hand-off copies the folder only when approvals is 1, and two wait in line", async () => {
  await start({ script: "call-gilb", calls: calls([{ name: "code_write", arguments: { path: "hop.txt", content: "hopped\n" } }]) });
  await waitGrok();
  const parent = await openTurn({ engine: "grok", mode: "code", prompt: "PARENT please", tools: [tool("run_named_role")] });
  const call = (await until(() => parent.events.find((e) => e[0] === "tool_request")))[1];
  const plain = await turn({ engine: "grok", prompt: "CODE-HOP plain", parentTurnId: parent.turnId, parentCallId: call.id });
  expect(plain.status).toBe(200);
  expect(fs.existsSync(path.join(app, "hop.txt"))).toBe(false);
  expect(rows().some((r) => r.event === "gilb-call" && String(r.text).includes("Unknown tool"))).toBe(true);
  const plainRow = rows().find((r) => r.method === "session/new" && r.overrideHasCode === false && typeof r.override === "string");
  expect(plainRow).toMatchObject({ overrideHasChat: false, overrideHasDepth: false, overrideHasMain: false });
  expect(plainRow.override).not.toContain("Use only the gilb tools");
  expect(plainRow.override).not.toContain("Fill in every field");
  expect(plainRow.override).not.toContain("Hands off to");
  expect(plainRow.override).toContain("gilb__read_record");
  const coded = await turn({ engine: "grok", prompt: "CODE-HOP with", approvals: 1, parentTurnId: parent.turnId, parentCallId: call.id });
  expect(coded.status, JSON.stringify(coded.json ?? coded.error)).toBe(200);
  expect(fs.readFileSync(path.join(app, "hop.txt"), "utf8")).toBe("hopped\n");
  const bareHop = rows().find((r) => r.method === "session/new" && r.overrideHasCode === true && r.overrideHasMain === false && r.overrideHasDepth === false && typeof r.override === "string");
  expect(bareHop).toMatchObject({ overrideHasChat: false, overrideHasGit: true });
  expect(bareHop.override).toContain("nothing to look for outside. Start with the work.");
  expect(bareHop.override).not.toContain("Fill in every field");
  expect(bareHop.override).not.toContain("You work for the turn that asked for you");
  expect(bareHop.override).not.toContain("Hands off to");
  const standards = await turn({ engine: "grok", prompt: "CODE-HOP standards", approvals: 1, parentTurnId: parent.turnId, parentCallId: call.id, tools: [tool("read_record")] });
  expect(standards.status, JSON.stringify(standards.json ?? standards.error)).toBe(200);
  const rich = rows().find((r) => r.method === "session/new" && r.overrideHasCode === true && r.overrideHasDepth === true && typeof r.override === "string");
  expect(rich).toMatchObject({ overrideHasMain: false, overrideHasChat: false, overrideHasGit: true });
  expect(rich.override).toContain("You work for the turn that asked for you");
  expect(rich.override).toContain("Fill in every field");
  expect(rich.override).toContain('When your instructions say "Hands off to" a standard, read that standard with the gilb tools');
  expect(rich.override).toContain("open them with the platform tools (find_standard or read_record)");
  expect(rich.override).not.toContain("Follow your own agent's steps");
  expect(rich.override).not.toContain("hand the job to its coding agent");
  expect(rich.override).toContain("Start with the work.");
  const parentTold = rows().find((r) => r.method === "session/new" && r.overrideHasMain === true && r.overrideHasCode === true);
  expect(parentTold.override).toContain("Follow your own agent's steps");
  expect(parentTold.overrideHasDepth).toBe(false);
  await fetch(`${base}/v1/tool-result`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: parent.turnId, id: call.id, result: "done", isError: false }) });
  await parent.done;

  envBox.FAKE_GROK_CODE_CALLS = calls([{ name: "code_run", arguments: { command: "sleep 2" } }]);
  const queued = await openTurn({ engine: "grok", mode: "code", prompt: "PARENT TWO", tools: [tool("run_named_role")] });
  await until(() => queued.events.filter((e) => e[0] === "tool_request").length === 2);
  const ids = queued.events.filter((e) => e[0] === "tool_request").map((e) => e[1]);
  const hops = await Promise.all(ids.map((c) => turn({ engine: "grok", prompt: "CODE-HOP queue", approvals: 1, parentTurnId: queued.turnId, parentCallId: c.id })));
  expect(hops.every((h) => h.status === 200 && !h.error)).toBe(true);
  const seq = rows().filter((r) => r.name === "code_run" && (r.event === "code-call-start" || r.event === "gilb-call")).map((r) => r.event);
  expect(seq).toEqual(["code-call-start", "gilb-call", "code-call-start", "gilb-call"]);
});

itDarwin("a second code turn in the same folder waits until the first has finished", async () => {
  await start({ calls: calls([{ name: "code_run", arguments: { command: "python3 -c \"open('started.txt','w').write('1'); import time; time.sleep(30)\"" } }]) });
  await waitGrok();
  const first = await openTurn({ engine: "grok", mode: "code", prompt: "CODE-TURN slow" });
  await until(() => fs.existsSync(path.join(app, "started.txt")), 120000);
  const second = await fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "other", engine: "grok", mode: "code" }),
  });
  expect(second.status).toBe(429);
  const body = await second.json();
  expect(body.code).toBe("CodeTurnRunning");
  await fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: first.turnId }) });
  await first.done;
  envBox.FAKE_GROK_CODE_CALLS = calls([{ name: "code_write", arguments: { path: "second.txt", content: "two\n" } }]);
  const again = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN again" });
  expect(again.status, JSON.stringify(again.json ?? again.error)).toBe(200);
  expect(fs.readFileSync(path.join(app, "second.txt"), "utf8")).toBe("two\n");
});

itDarwin("a kept self-test failure refuses a code turn and hello says code turns are off", async () => {
  let release = () => {};
  const gate = new Promise((r) => { release = r; });
  let n = 0;
  await start({
    grokSelfTest: async () => {
      n += 1;
      await gate;
      return { ok: false, reason: "The box could not start the sandbox." };
    },
  });
  const g = await waitGrok();
  expect(g.codeTurns).toBe(true);
  const t0 = Date.now();
  const hello = await pairedHello();
  expect(Date.now() - t0).toBeLessThan(2000);
  expect(grokOf(hello).codeTurns).toBe(true);
  release();
  await until(async () => {
    const next = grokOf(await pairedHello());
    return next && next.codeTurns === false ? next : null;
  });
  const refused = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN" });
  expect(refused.status).toBe(400);
  expect(refused.json.error).toBe("The box could not start the sandbox.");
  expect(n).toBeGreaterThan(0);
  expect(fs.readdirSync(app)).toEqual([]);
});

itPosix("where the box cannot run, the turn is refused with the box's own reason and the check is not started", async () => {
  let n = 0;
  await start({ codePlatform: "linux", grokSelfTest: async () => { n += 1; return { ok: true, skipped: false }; } });
  const g = await waitGrok();
  expect(g.ready).toBe(true);
  expect(g.codeTurns).toBe(false);
  expect(g.approvals).toEqual(["session"]);
  const refused = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN" });
  expect(refused.status).toBe(400);
  expect(refused.json.error).toBe(BOX_UNAVAILABLE);
  expect(n).toBe(0);
});

itDarwin("--diag logs times and tool names only", async () => {
  await start({ diag: true, calls: calls([{ name: "code_write", arguments: { path: "d.txt", content: "d\n" } }]) });
  await waitGrok();
  const t = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN diag" });
  expect(t.status).toBe(200);
  expect(fs.readFileSync(path.join(app, "d.txt"), "utf8")).toBe("d\n");
  const diag = lines.filter((l) => l.startsWith("grok diag"));
  expect(diag.some((l) => l.startsWith("grok diag ready ms="))).toBe(true);
  expect(diag.some((l) => l.startsWith("grok diag tool name=gilb__code_write ms="))).toBe(true);
  expect(diag.some((l) => /^grok diag end rounds=\d+ total=\d+$/.test(l))).toBe(true);
  expect(diag.every((l) => !l.includes(app) && !l.includes(dir) && !l.includes("d.txt"))).toBe(true);
});

const childPy = (token) => `import os,time; p=os.fork(); (os.setsid(), open('child.pid','w').write(str(os.getpid())), time.sleep(300)) if p==0 else open('parent.tok','w').write('${token}')`;
const psHas = (token) => execFileSync("ps", ["-ax", "-o", "command="], { encoding: "utf8" }).includes(token);

itDarwin("a failed resume retries, the second run writes and leaves a detached child, and a late call from the first run does not reach it", async () => {
  const token = `gretry${process.pid}${Date.now()}`;
  const windowPy = "import time; open('run2.txt','w').write('1'); time.sleep(4)";
  await start({
    urlFile: true,
    env: { FAKE_GROK_RESUME_FAIL: "1" },
    calls: calls([
      { name: "code_run", arguments: { command: `python3 -c ${JSON.stringify(windowPy)}` } },
      { name: "code_write", arguments: { path: "retry.txt", content: "yes\n" } },
      { name: "code_run", arguments: { command: `python3 -c ${JSON.stringify(childPy(token))}` } },
    ]),
  });
  await waitGrok();
  const t = await openTurn({ engine: "grok", mode: "code", prompt: "CODE-TURN retry", sessionId: "11111111-1111-4111-8111-111111111111" });
  await until(() => fs.existsSync(path.join(app, "run2.txt")), 120000);
  const urls = fs.readFileSync(path.join(dir, "urls.txt"), "utf8").trim().split("\n").filter(Boolean);
  expect(urls.length).toBeGreaterThanOrEqual(2);
  expect(urls[0]).not.toBe(urls[1]);
  const late = await fetch(urls[0], {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "code_write", arguments: { path: "late.txt", content: "no\n" } } }),
  });
  const lateBody = await late.json();
  expect(lateBody.result.content[0].text).toContain(GROK_CODE_ENDED);
  expect(fs.existsSync(path.join(app, "late.txt"))).toBe(false);
  await t.done;
  expect(fs.readFileSync(path.join(app, "retry.txt"), "utf8")).toBe("yes\n");
  const pid = await pidOf(path.join(app, "child.pid"));
  await until(() => dead(pid), 20000);
  expect(dead(pid)).toBe(true);
  expect(psHas(token)).toBe(false);
});

itDarwin("a message queued during a code turn is a second run whose code_write works, and nothing is left", async () => {
  const token = `gqueue${process.pid}${Date.now()}`;
  const holdPy = "open('started.txt','w').write('1'); import time; time.sleep(4)";
  await start({
    env: { FAKE_GROK_CODE_CALLS_NEXT: calls([
      { name: "code_write", arguments: { path: "queued.txt", content: "queued\n" } },
      { name: "code_run", arguments: { command: `python3 -c ${JSON.stringify(childPy(token))}` } },
    ]) },
    calls: calls([{ name: "code_run", arguments: { command: `python3 -c ${JSON.stringify(holdPy)}` } }]),
  });
  await waitGrok();
  const t = await openTurn({ engine: "grok", mode: "code", prompt: "CODE-TURN hold" });
  await until(() => t.turnId && fs.existsSync(path.join(app, "started.txt")), 120000);
  const queued = await fetch(`${base}/v1/turns/${t.turnId}/input`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ text: "QUEUE-TURN write the file" }),
  });
  expect(queued.status).toBe(409);
  expect((await queued.json()).queued).toBe(true);
  await t.done;
  expect(t.events.find((e) => e[0] === "error")).toBeUndefined();
  expect(fs.readFileSync(path.join(app, "queued.txt"), "utf8")).toBe("queued\n");
  const pid = await pidOf(path.join(app, "child.pid"));
  await until(() => dead(pid), 20000);
  expect(dead(pid)).toBe(true);
  expect(psHas(token)).toBe(false);
});

itDarwin("Stop during the second run leaves nothing", async () => {
  const token = `gstop2${process.pid}${Date.now()}`;
  const holdPy = "open('started.txt','w').write('1'); import time; time.sleep(4)";
  const stayPy = `import os,time; p=os.fork(); (os.setsid(), open('child.pid','w').write(str(os.getpid())), time.sleep(300)) if p==0 else (open('parent.tok','w').write('${token}'), time.sleep(300))`;
  await start({
    env: { FAKE_GROK_CODE_CALLS_NEXT: calls([
      { name: "code_run", arguments: { command: `python3 -c ${JSON.stringify(stayPy)}` } },
      { name: "code_write", arguments: { path: "late.txt", content: "no\n" } },
    ]) },
    calls: calls([{ name: "code_run", arguments: { command: `python3 -c ${JSON.stringify(holdPy)}` } }]),
  });
  await waitGrok();
  const t = await openTurn({ engine: "grok", mode: "code", prompt: "CODE-TURN hold" });
  await until(() => t.turnId && fs.existsSync(path.join(app, "started.txt")), 120000);
  const queued = await fetch(`${base}/v1/turns/${t.turnId}/input`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ text: "QUEUE-TURN stay" }),
  });
  expect(queued.status).toBe(409);
  const pid = await pidOf(path.join(app, "child.pid"));
  const res = await fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: t.turnId }) });
  expect((await res.json()).cancelled).toBe(true);
  await until(() => dead(pid), 20000);
  await t.done;
  expect(dead(pid)).toBe(true);
  expect(psHas(token)).toBe(false);
  expect(fs.existsSync(path.join(app, "late.txt"))).toBe(false);
});

itDarwin("a slow self-test failure lasts 60 seconds, then hello says code turns are on and the check runs again", async () => {
  let clock = 5_000_000;
  let n = 0;
  let fail = true;
  await start({
    now: () => clock,
    grokSelfTest: async () => {
      n += 1;
      if (fail) return { ok: false, reason: "The box could not finish its check." };
      return { ok: true, skipped: false };
    },
  });
  await waitGrok();
  await until(async () => (grokOf(await pairedHello()).codeTurns === false ? true : null));
  const afterFail = n;
  expect(afterFail).toBeGreaterThan(0);
  const refused = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN" });
  expect(refused.status).toBe(400);
  expect(refused.json.error).toBe("The box could not finish its check.");
  expect(n).toBe(afterFail);
  clock += 59_999;
  expect(grokOf(await pairedHello()).codeTurns).toBe(false);
  expect(n).toBe(afterFail);
  clock += 1;
  expect(grokOf(await pairedHello()).codeTurns).toBe(true);
  await until(() => n > afterFail);
  await until(async () => (grokOf(await pairedHello()).codeTurns === false ? true : null));
  const mid = n;
  clock += 60_000;
  fail = false;
  expect(grokOf(await pairedHello()).codeTurns).toBe(true);
  const ran = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN again" });
  expect(ran.status, JSON.stringify(ran.json ?? ran.error)).toBe(200);
  expect(n).toBeGreaterThan(mid);
});

itDarwin("a failure that cannot change stays after 60 seconds", async () => {
  const reasons = [
    "sandbox-exec is not on this Mac, so Code with Grok cannot start.",
    "Perl is not on this Mac, so the box is unavailable.",
  ];
  for (let i = 0; i < reasons.length; i++) {
    const reason = reasons[i];
    let clock = 8_000_000;
    let n = 0;
    await start({
      now: () => clock,
      grokSelfTest: async () => { n += 1; return { ok: false, reason }; },
    });
    await waitGrok();
    await until(async () => (grokOf(await pairedHello()).codeTurns === false ? true : null));
    const seen = n;
    clock += 120_000;
    expect(grokOf(await pairedHello()).codeTurns).toBe(false);
    expect(n).toBe(seen);
    const refused = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN" });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toBe(reason);
    expect(n).toBe(seen);
    if (i < reasons.length - 1) {
      expectCleanBoots();
      await bridge.close();
      bridge = undefined;
      const gone = dir;
      dir = "";
      await removeTestDir(gone);
    }
  }
});

itPosix("not a Mac stays refused after 60 seconds and the check is not started", async () => {
  let clock = 9_000_000;
  let n = 0;
  await start({ now: () => clock, codePlatform: "linux", grokSelfTest: async () => { n += 1; return { ok: true, skipped: false }; } });
  const g = await waitGrok();
  expect(g.codeTurns).toBe(false);
  clock += 120_000;
  expect(grokOf(await pairedHello()).codeTurns).toBe(false);
  const refused = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN" });
  expect(refused.status).toBe(400);
  expect(refused.json.error).toBe(BOX_UNAVAILABLE);
  expect(n).toBe(0);
});

itDarwin("two code turns that start together share one check", async () => {
  let phase = "go";
  let n = 0;
  let release = () => {};
  const held = new Promise((r) => { release = r; });
  await start({
    grokSelfTest: async () => {
      n += 1;
      if (phase === "hold") await held;
      return { ok: true, skipped: false };
    },
  });
  await waitGrok();
  await until(() => n >= 1);
  await delay(50);
  phase = "hold";
  const seen = n;
  let aDone = false;
  let bDone = false;
  const post = () => fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "CODE-TURN share", engine: "grok", mode: "code" }),
  });
  const a = post().then((r) => { aDone = true; return r; });
  const b = post().then((r) => { bDone = true; return r; });
  try {
    await until(() => n >= seen + 1);
    await delay(400);
    expect(n).toBe(seen + 1);
    expect(aDone).toBe(false);
    expect(bDone).toBe(false);
  } finally {
    release();
  }
  const [ra, rb] = await Promise.all([a, b]);
  await ra.text();
  await rb.text();
});

itDarwin("two folders at once do not share a check: one is refused and the other runs", async () => {
  let release = () => {};
  const held = new Promise((r) => { release = r; });
  const seen = [];
  await start({
    grokSelfTest: async (input) => {
      const name = path.basename(input.folder);
      if (name === "bad" || name === "good") {
        seen.push(name);
        await held;
        if (name === "bad") return { ok: false, reason: "This folder is not for code." };
      }
      return { ok: true, skipped: false };
    },
  });
  await waitGrok();
  fs.mkdirSync(path.join(app, "bad"));
  fs.mkdirSync(path.join(app, "good"));
  const post = (project) => fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "CODE-TURN", engine: "grok", mode: "code", project }),
  });
  const bad = post("bad");
  const good = post("good");
  try {
    await until(() => seen.includes("bad") && seen.includes("good"));
  } finally {
    release();
  }
  const [rb, rg] = await Promise.all([bad, good]);
  expect(rb.status).toBe(400);
  expect((await rb.json()).error).toBe("This folder is not for code.");
  expect(rg.status).toBe(200);
  await rg.text();
  expect(seen.filter((n) => n === "bad").length).toBeGreaterThan(0);
  expect(seen.filter((n) => n === "good").length).toBeGreaterThan(0);
});

itDarwin("one step runs side by side, and a command sees the writes that arrived with it", async () => {
  await start({ script: "slow", urlFile: true, env: { FAKE_GROK_DELAY_MS: "25000" } });
  await waitGrok();
  fs.mkdirSync(path.join(app, ".git"));
  fs.mkdirSync(path.join(app, "node_modules"));
  fs.mkdirSync(path.join(app, ".npm-cache"));
  fs.mkdirSync(path.join(app, "src"));
  fs.writeFileSync(path.join(app, "ok.txt"), "ok\n");
  fs.writeFileSync(path.join(app, "bad\u0001x.txt"), "no\n");
  const t = await openTurn({ engine: "grok", mode: "code", prompt: "CODE-TURN where" });
  await until(() => fs.existsSync(path.join(dir, "urls.txt")) && fs.readFileSync(path.join(dir, "urls.txt"), "utf8").trim());
  const url = fs.readFileSync(path.join(dir, "urls.txt"), "utf8").trim().split("\n").filter(Boolean).at(-1);
  const told = rows().find((r) => r.method === "session/new" && typeof r.override === "string" && r.override.includes("gilb__code_write(path, content)")).override;
  const block = /<<<\n([\s\S]*?)\n>>>/.exec(told)[1].split("\n");
  expect(told).toContain("The folder is named app.");
  expect(told).toContain("nothing to look for outside. Start with the work.");
  expect(block).toContain("ok.txt");
  expect(block).toContain("src/");
  expect(block.some((n) => n.includes("\u0001") || n.includes("bad"))).toBe(false);
  expect(block).not.toContain(".git/");
  expect(block).not.toContain("node_modules/");
  expect(block).not.toContain(".npm-cache/");
  expect(told).not.toContain(CODER_STANDARDS_SENTENCE);
  const call = (id, name, args) => fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  }).then(async (r) => ({ status: r.status, text: await r.text() }));
  const sleepP = call(1, "code_run", { command: "sleep 0.8" });
  await delay(200);
  const readAt = Date.now();
  const read = await call(2, "code_read", { path: "ok.txt" });
  const readMs = Date.now() - readAt;
  expect(read.text).toContain("ok");
  expect(readMs).toBeLessThan(400);
  await sleepP;
  const u = new URL(url);
  const heldBody = JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "code_write", arguments: { path: "a.txt", content: "AAA\n" } } });
  const socket = net.connect({ host: "127.0.0.1", port: Number(u.port) });
  const sockChunks = [];
  socket.on("data", (c) => sockChunks.push(c));
  await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); });
  socket.write(`POST ${u.pathname} HTTP/1.1\r\nHost: 127.0.0.1:${u.port}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: ${Buffer.byteLength(heldBody)}\r\nConnection: close\r\n\r\n`);
  const bWrite = call(5, "code_write", { path: "b.txt", content: "BBB\n" });
  let runDone = false;
  const runP = call(6, "code_run", { command: "cat a.txt b.txt" }).then((r) => { runDone = true; return r; });
  await delay(120);
  expect(runDone).toBe(false);
  socket.write(heldBody);
  const run = await runP;
  await bWrite;
  socket.end();
  expect(run.text).toContain("AAA");
  expect(run.text).toContain("BBB");
  expect(fs.readFileSync(path.join(app, "a.txt"), "utf8")).toBe("AAA\n");
  const batch = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify([
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "code_write", arguments: { path: "c.txt", content: "CCC\n" } } },
      { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "code_write", arguments: { path: "d.txt", content: "DDD\n" } } },
      { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "code_run", arguments: { command: "cat c.txt d.txt" } } },
    ]),
  });
  const batchBody = await batch.json();
  expect(batchBody[2].result.content[0].text).toContain("CCC");
  expect(batchBody[2].result.content[0].text).toContain("DDD");
  await fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: t.turnId }) });
  await t.done;
  for (const name of fs.readdirSync(app)) {
    const p = path.join(app, name);
    if (fs.lstatSync(p).isDirectory()) fs.rmSync(p, { recursive: true, force: true });
    else fs.rmSync(p);
  }
  for (let i = 0; i < 61; i++) fs.writeFileSync(path.join(app, `f${String(i).padStart(2, "0")}.txt`), "x");
  envBox.FAKE_GROK_SCRIPT = "code";
  envBox.FAKE_GROK_CODE_CALLS = "[]";
  const more = await turn({ engine: "grok", mode: "code", prompt: "CODE-TURN more", tools: [{ name: "find_standard", description: "standards", inputSchema: { type: "object", properties: {} } }] });
  expect(more.status).toBe(200);
  const again = rows().filter((r) => r.method === "session/new" && typeof r.override === "string").at(-1).override;
  const names = /<<<\n([\s\S]*?)\n>>>/.exec(again)[1].split("\n");
  expect(names).toHaveLength(60);
  expect(again).toContain("There are more names than this list shows.");
  expect(again).toContain("find_standard or read_record");
  expect(again).not.toContain("Follow your own agent's steps");
  expect(again).toContain("nothing to look for outside. Start with the work.");
});

itPosix("a Claude turn and a Codex turn get Unknown tool for a code tool, and no file", async () => {
  await start({ grok: false, codex: true, workspace: true });
  const claude = await turn({ prompt: "please CODETOOL", tools: [tool("echo_word")] });
  expect(claude.status).toBe(200);
  expect(fs.existsSync(path.join(app, "codetool.txt"))).toBe(false);
  expect(fs.existsSync(path.join(work, "codetool.txt"))).toBe(false);
  const clog = readRows(claudeLog).find((r) => r.event === "code-tool");
  expect(String(clog?.text)).toContain("Unknown tool");
  const codexHello = await until(async () => {
    const h = await pairedHello();
    const c = h.engines?.find((e) => e.id === "codex");
    return c && !c.checking ? h : null;
  }, 40000);
  expect(codexHello.engines.find((e) => e.id === "codex").installed).toBe(true);
  const codex = await turn({ engine: "codex", prompt: "please CODETOOL", tools: [tool("echo_word")] });
  expect(codex.status, JSON.stringify(codex.json ?? codex.error)).toBe(200);
  expect(fs.existsSync(path.join(app, "codetool.txt"))).toBe(false);
  const xlog = readRows(codexLog).find((r) => r.event === "code-tool");
  expect(String(xlog?.text)).toContain("Unknown tool");
});
