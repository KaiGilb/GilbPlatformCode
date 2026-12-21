// @vitest-environment node
/**
 * Chat.CodexConnect step 4, W1a: the bridge runs a Codex chat turn's research hop the connector's way (C4): one `codex exec --json` process per hop, a PreToolUse hook that
 * allows only a web search and this hop's two tools, a reader that checks every stream item against the hook's own log, and a guard on open_page / save_findings.
 * Hermetic: the stand-in `codex` (fake-codex.mjs for the chat turn's app-server, fake-codex-exec.mjs for doctor, features and exec). The stand-in really runs the hook command it is given,
 * through a shell, and the hook is the built bridge.mjs started as `--codex-web-hook`, so the whole guard is exercised end to end.
 * NOT proven here (no real Codex was run): that real Codex 0.174 sends params._meta.callId over the HTTP transport (measured only over stdio, trial P2) and names the tools mcp__gilb__<tool>.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createBridge,
  FINDINGS_NOTE,
  CODEX_DISABLE_FEATURES,
  CODEX_WEB_VERSION_PREFIX,
  codexExecArgs,
  codexWebArgsFrom,
  codexWebExecArgs,
  codexWebFeaturesOk,
  codexWebHookCommand,
  codexWebHookDecision,
  codexWebReader,
  codexWebVersionOk,
  codexResearchOwnSetupRefusal,
  readHookLog,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const BUILT = path.join(HERE, "../bridge/bridge.mjs");
const APP = "http://localhost:5197";
const PUBLIC = "93.184.216.34";
const GOOD = { question: "What are typical lead times for solar panel imports into Norway?", purpose: "General background for a planning note" };
const BYPASS = "`--dangerously-bypass-hook-trust` is enabled. Enabled hooks may run without review for this invocation.";
const STOPPED = "The research run on Codex was stopped: ";

let dir;
let bridge;
let base;
let secret;
let codexLog;
let servers = [];
let open = [];

const fakeKeep = (env) => Object.keys(env).filter((n) => n.startsWith("FAKE_CODEX_"));
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => {
  for (let i = 0; i < ms / 25; i++) {
    const v = await fn();
    if (v) return v;
    await delay(25);
  }
  throw new Error("timed out waiting");
};
const rows = () => {
  if (!codexLog || !fs.existsSync(codexLog)) return [];
  return fs.readFileSync(codexLog, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
};
const execRows = () => rows().filter((r) => r.event === "exec");
const hookRows = () => rows().filter((r) => r.event === "hook");
const mcpRows = () => rows().filter((r) => r.event === "mcp");
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function startBridge({ env = {}, opts = {} } = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-codexweb-")));
  codexLog = path.join(dir, "codex.log");
  fs.mkdirSync(path.join(dir, "codex-home"));
  const childEnvIn = { ...process.env, FAKE_CODEX_LOG: codexLog, CODEX_HOME: path.join(dir, "codex-home"), ...env };
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE_CLAUDE,
    codexBin: FAKE_CODEX,
    allowedOrigins: [APP],
    workDir: path.join(dir, "work"),
    home: dir,
    log: () => {},
    ...opts,
    platformOpts: { ...(opts.platformOpts ?? {}), codexKeepEnv: fakeKeep(childEnvIn) },
    env: childEnvIn,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}

afterEach(async () => {
  for (const t of open) t.close();
  open = [];
  await bridge?.close();
  bridge = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections?.();
    await new Promise((r) => s.close(r));
  }
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

/** A turn left open: the events so far, the turn id, and `done` (the stream ended). */
async function openTurn(extra) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    signal: ctl.signal,
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }),
  });
  const t = { status: res.status, events: [], turnId: "", json: null, close: () => ctl.abort(), done: Promise.resolve() };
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
const api = async (route, body = {}) => {
  const res = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const evs = (t, name) => t.events.filter((e) => e[0] === name).map((e) => e[1]);
const spec = (name) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });

/** A Codex chat turn whose model asks for research; the person's card is answered with `allow`. Returns the parent and, on a yes, the relayed call. */
async function askForResearch(allow, brief) {
  const prompt = brief ? `RESEARCHCALL:${Buffer.from(JSON.stringify(brief)).toString("base64")}` : "RESEARCHCALL";
  const parent = await openTurn({ engine: "codex", prompt, tools: [spec("ask_agent_research")] });
  await until(() => parent.events.some((e) => e[0] === "approval_request"));
  const card = evs(parent, "approval_request").at(-1);
  expect((await api("/v1/approval", { turnId: parent.turnId, id: card.id, allow })).status).toBe(200);
  if (!allow) return { parent, card };
  await until(() => parent.events.some((e) => e[0] === "tool_request"));
  return { parent, card, call: evs(parent, "tool_request").find((r) => r.name === "ask_agent_research") };
}
const hopBody = (parent, call, extra = {}) => ({ system: "You are Agent.Research.", prompt: "Find the answer.", tools: [], web: 1, parentTurnId: parent.turnId, parentCallId: call.id, ...extra });
const flowEnv = (steps, extra = {}) => ({ FAKE_CODEX_WEBFLOW: JSON.stringify(steps), ...extra });

// ---------------------------------------------------------------------------- the page server for open_page
const A = "https://www.example.org/a";
const PAGE = "The tower was finished in 1889 and is 330 metres tall.";
const QUOTE = "finished in 1889 and is 330 metres tall";
const SAVE = { answered: "yes", findings: [{ claim: "The tower is 330 m tall.", address: A, quote: QUOTE, period: "1889" }] };
let pageHits = 0;
async function pageServer(body) {
  const server = http.createServer((req, res) => {
    pageHits += 1;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(body);
  });
  servers.push(server);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return server;
}
const fakeDeps = (server, extra = {}) => ({
  lookupAll: async () => [{ address: PUBLIC, family: 4 }],
  transport: (req) => new Promise((resolve, reject) => {
    const r = http.request({ hostname: "127.0.0.1", port: server.address().port, path: req.path, method: "GET", headers: req.headers, agent: false, signal: req.signal }, resolve);
    r.on("error", reject);
    r.end();
  }),
  now: () => new Date("2026-12-03T10:00:00Z"),
  allowedWaitMs: 600,
  ...extra,
});
const HAPPY = [
  { search: { q: "tower height", urls: [A, "https://www.example.org/b"] } },
  { mcp: { tool: "open_page", args: { url: A } } },
  { mcp: { tool: "save_findings", args: SAVE } },
  { text: "MODEL OWN CLOSING TEXT" },
];
const FINDINGS = JSON.stringify({
  role: "Agent.Research",
  answered: "yes",
  findings: [{ claim: "The tower is 330 m tall.", address: A, quote: QUOTE, period: "1889", dateRead: "2026-12-03" }],
  dropped: 0,
  opened: [A],
  note: FINDINGS_NOTE,
});

/** A whole round: ask, yes, the hop, the hop's findings back into the chat turn. */
async function wholeRound() {
  const server = await pageServer(PAGE);
  await startBridge({ env: flowEnv(HAPPY), opts: { researchDeps: fakeDeps(server) } });
  const { parent, card, call } = await askForResearch(true);
  const hop = await openTurn(hopBody(parent, call));
  await hop.done;
  return { parent, card, call, hop };
}

// ====================================================================================================================
describe("a Codex chat turn asks for research and the hop runs on Codex", () => {
  it("1. the card is the one a Claude turn shows; yes runs one codex exec and its findings reach the chat turn, with payer person-codex", async () => {
    const { parent, card, call, hop } = await wholeRound();
    // The same card text as Claude's (researchTurn.test.mjs: summary, no detail, notice, scope once only).
    expect(card.tool).toBe("ask_agent_research");
    expect(card.summary).toBe(`Search the web for: ${GOOD.question}\nPurpose: ${GOOD.purpose}`);
    expect("detail" in card).toBe(false);
    expect(card.notice).toBe("Only this text leaves for the web. Check that nothing private is in it.");
    expect(card.scopes).toEqual(["once"]);
    // The hop's one message: exactly the findings JSON, never the model's closing text, paid by the person's Codex.
    const msgs = evs(hop, "message");
    expect(msgs).toHaveLength(1);
    expect(msgs[0].content).toBe(FINDINGS);
    expect(msgs[0].payer).toBe("person-codex");
    expect(JSON.stringify(hop.events)).not.toContain("MODEL OWN CLOSING TEXT");
    expect(evs(hop, "error")).toHaveLength(0);
    expect(evs(hop, "activity").map((a) => a.tool)).toEqual(["WebSearch", "open_page", "save_findings"]);
    expect(evs(hop, "activity")[0].summary).toBe("tower height");
    // The findings go back as the research tool's result; the chat turn's model sees exactly them.
    expect((await api("/v1/tool-result", { turnId: parent.turnId, id: call.id, result: msgs[0].content, isError: false })).status).toBe(200);
    await until(() => parent.events.some((e) => e[0] === "message"));
    expect(parent.events.find((e) => e[0] === "message")[1].content).toBe(FINDINGS);
    expect(parent.events.find((e) => e[0] === "message")[1].payer).toBe("person-codex");
    // The hook ran for every call, on the real stand-in's stream: the search (webrun), then the two tools of this hop.
    expect(hookRows().map((h) => [h.tool, h.allowed])).toEqual([["webrun", true], ["mcp__gilb__open_page", true], ["mcp__gilb__save_findings", true]]);
    expect(mcpRows().map((m) => m.isError)).toEqual([false, false]);
    expect(pageHits).toBeGreaterThan(0);
  });

  it("2. a no is the same as Claude's no: the sentence, nothing relayed, no process of a hop", async () => {
    await startBridge({ env: flowEnv(HAPPY) });
    const { parent } = await askForResearch(false);
    await until(() => parent.events.some((e) => e[0] === "message"));
    expect(parent.events.find((e) => e[0] === "message")[1].content).toBe("The person did not allow this search.");
    expect(parent.events.some((e) => e[0] === "tool_request")).toBe(false);
    expect(rows().filter((r) => ["doctor", "features", "exec"].includes(r.event))).toEqual([]);
  });

  it("1b. one codex exec per hop, never the chat turn's process; the argv is the connector's with the bridge's one HTTP server; a fresh folder that is gone afterwards", async () => {
    await wholeRound();
    const exec = execRows();
    expect(exec).toHaveLength(1);
    const appServerPids = new Set(rows().filter((r) => r.event === "rpc").map((r) => r.pid));
    expect(appServerPids.size).toBeGreaterThan(0);
    expect(appServerPids.has(exec[0].pid)).toBe(false);
    const argv = exec[0].argv;
    expect(argv.slice(0, 6)).toEqual(["exec", "--json", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--strict-config"]);
    expect(argv[argv.indexOf("-s") + 1]).toBe("read-only");
    expect(argv).toContain('web_search="cached"');
    expect(argv).not.toContain('web_search="disabled"');
    expect(argv).toContain("--dangerously-bypass-hook-trust");
    expect(argv.at(-1)).toBe("-");
    for (const flag of ["skills.include_instructions=false", "skills.bundled.enabled=false", "project_doc_max_bytes=0", "project_root_markers=[]"]) expect(argv).toContain(flag);
    const url = argv.find((a) => a.startsWith("mcp_servers.gilb.url="));
    expect(JSON.parse(url.slice("mcp_servers.gilb.url=".length))).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]{16}\/[0-9a-f]{48}$/);
    expect(argv).toContain('mcp_servers.gilb.default_tools_approval_mode="approve"');
    expect(argv.filter((a) => a.includes("mcp_servers.GilbPlatform"))).toEqual([]);
    // The folder: a fresh gilb-hop-* temp folder, the run's cwd, removed after the hop (the guard log and the instructions go with it).
    expect(path.basename(exec[0].cwd)).toMatch(/^gilb-hop-[A-Za-z0-9]{6}$/);
    await until(() => !fs.existsSync(exec[0].cwd));
    expect(exec[0].instructions).toBe("You are Agent.Research.");
    expect(exec[0].prompt.startsWith("Find the answer.")).toBe(true);
    // The person's keys never reach the process.
    expect(exec[0].hasCodexApiKey).toBe(false);
    expect(exec[0].hasOpenaiApiKey).toBe(false);
  });

  it("2b. exactly one PreToolUse hook, onFailure block, whose command is `node <this bridge file> --codex-web-hook <the hop's log>`", async () => {
    await wholeRound();
    const argv = execRows()[0].argv;
    const hooks = argv.filter((a) => a.startsWith("hooks."));
    expect(hooks).toHaveLength(1);
    expect(hooks[0]).toMatch(/^hooks\.PreToolUse=\[\{hooks=\[\{type="command",command=".*",onFailure="block"\}\]\}\]$/);
    expect(hooks[0]).not.toContain("continue");
    const command = JSON.parse(/command=("(?:[^"\\]|\\.)*")/.exec(hooks[0])[1]);
    // codexWebHookCommand quotes with single quotes on POSIX and double quotes on win32; accept the platform's own.
    const logMatch = /--codex-web-hook (?:'([^']+)'|"([^"]+)")$/.exec(command);
    const log = logMatch[1] ?? logMatch[2];
    expect(command).toBe(codexWebHookCommand(process.execPath, fs.realpathSync(BUILT), log));
    const strip = (p) => p.replace(/^\/private(?=\/var\/)/, "");
    // The log path and the child's cwd come from one mkdtemp path. On Windows the child's process.cwd() could differ in letter case, and an 8.3 short name
    // cannot be resolved once the hop's folder is gone; so compare through realpath.native while the folder still exists, else case-insensitively with normalised separators.
    const same = (a, b) => {
      if (process.platform !== "win32") return strip(a) === strip(b);
      const real = (x) => { try { return fs.realpathSync.native(x); } catch { return path.normalize(x); } };
      return real(a).toLowerCase() === real(b).toLowerCase();
    };
    expect(same(path.dirname(log), execRows()[0].cwd)).toBe(true);
    // hooks and multi_agent_v2 stay ON for this hop, the shell and the other agents stay off.
    const disabled = argv.flatMap((a, i) => (a === "--disable" ? [argv[i + 1]] : []));
    expect(disabled).not.toContain("hooks");
    expect(disabled).not.toContain("multi_agent_v2");
    expect(disabled).toContain("shell_tool");
    expect(argv).toContain("features.multi_agent_v2.enabled=true");
    expect(argv).toContain("features.multi_agent_v2.disable_native_tools=true");
  });
});

// ====================================================================================================================
const base0 = (tool_name, tool_input, extra = {}) => ({
  session_id: "01a241a0-a031-74c0-9b84-f234ce9c2c0f",
  turn_id: "01a241a0-a41b-7873-8cea-795575f85701",
  transcript_path: null,
  cwd: "/tmp/x",
  hook_event_name: "PreToolUse",
  model: "gpt-6.2-sol",
  permission_mode: "default",
  tool_name,
  tool_input,
  tool_use_id: "exec-71338dd7-6a7c-4ba7-93b2-ec5278aa8a32",
  ...extra,
});
const REAL = {
  search: base0("webrun", { search_query: [{ q: "Example Domain IANA" }], response_length: "short" }),
  open: base0("webrun", { open: [{ ref_id: "https://example.com" }], response_length: "short" }),
  find: base0("webrun", { find: [{ ref_id: "turn1view0", pattern: "documents" }], response_length: "short" }),
  click: base0("webrun", { click: [{ ref_id: "turn1view0", id: 0 }], response_length: "short" }),
  image_query: base0("webrun", { image_query: [{ q: "waterfalls" }], response_length: "short" }),
  finance: base0("webrun", { finance: [{ ticker: "AMD", type: "equity", market: "USA" }], response_length: "short" }),
  weather: base0("webrun", { weather: [{ location: "Oslo, Norway" }], response_length: "short" }),
  sports: base0("webrun", { sports: [{ fn: "standings", league: "nba" }], response_length: "short" }),
  time: base0("webrun", { time: [{ utc_offset: "+01:00" }], response_length: "short" }),
  openPage: base0("mcp__gilb__open_page", { url: "https://nodejs.org/en/download/current/" }),
  save: base0("mcp__gilb__save_findings", { answered: "yes", findings: [] }),
};

describe("3. codexWebHookDecision (the connector's C4 cases, with the bridge's tool names)", () => {
  it("allowed: a search with and without response_length, four searches, a q of 300, and the two gilb tools with any input", () => {
    expect(codexWebHookDecision(REAL.search)).toMatchObject({ allow: true, name: "webrun", id: REAL.search.tool_use_id });
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "node lts" }] })).allow).toBe(true);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "a" }, { q: "b" }, { q: "c" }, { q: "d" }] })).allow).toBe(true);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "x".repeat(300) }] })).allow).toBe(true);
    expect(codexWebHookDecision(REAL.openPage).allow).toBe(true);
    expect(codexWebHookDecision(REAL.save).allow).toBe(true);
    expect(codexWebHookDecision(base0("mcp__gilb__open_page", {})).allow).toBe(true);
  });
  for (const key of ["open", "find", "click", "image_query", "finance", "weather", "sports", "time"]) {
    it(`denied: web sub-command ${key}`, () => {
      const d = codexWebHookDecision(REAL[key]);
      expect(d.allow).toBe(false);
      expect(d.reason).toBeTruthy();
    });
  }
  it("denied: a search plus an open, extra keys at the top and in an entry, a bad entry", () => {
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "a" }], open: [{ ref_id: "https://example.com" }] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "a" }], response_length: "short", domains: ["x.com"] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "a", domains: ["x.com"] }] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "a", recency: 3 }] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{}] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: 5 }] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: ["a"] })).allow).toBe(false);
  });
  it("denied: q empty, over 300, or with a line break; no query, five queries, not an array; another response_length", () => {
    for (const q of ["", "x".repeat(301), "a\nb", "a\rb"]) expect(codexWebHookDecision(base0("webrun", { search_query: [{ q }] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [] })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [1, 2, 3, 4, 5].map((n) => ({ q: "q" + n })) })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: { q: "a" } })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "a" }], response_length: "long" })).allow).toBe(false);
    expect(codexWebHookDecision(base0("webrun", { search_query: [{ q: "a" }], response_length: 3 })).allow).toBe(false);
    for (const bad of [null, [], "x", 5, undefined]) expect(codexWebHookDecision(base0("webrun", bad)).allow).toBe(false);
  });
  it("denied: PostToolUse and other event names", () => {
    expect(codexWebHookDecision({ ...REAL.search, hook_event_name: "PostToolUse" }).allow).toBe(false);
    expect(codexWebHookDecision({ ...REAL.search, hook_event_name: "pretooluse" }).allow).toBe(false);
    const { hook_event_name, ...rest } = REAL.search;
    expect(codexWebHookDecision(rest).allow).toBe(false);
  });
  it("denied: shell and apply_patch, the connector's own server name, another server, an unknown tool of gilb, a lookalike", () => {
    expect(codexWebHookDecision(base0("apply_patch", { input: "*** Begin Patch" })).allow).toBe(false);
    expect(codexWebHookDecision(base0("Bash", { command: "ls" })).allow).toBe(false);
    expect(codexWebHookDecision(base0("exec", { command: "ls" })).allow).toBe(false);
    expect(codexWebHookDecision(base0("spawn_agent", {})).allow).toBe(false);
    expect(codexWebHookDecision(base0("mcp__GilbPlatform__open_page", { url: "https://x.com" })).allow).toBe(false);
    expect(codexWebHookDecision(base0("mcp__Other__open_page", { url: "https://x.com" })).allow).toBe(false);
    expect(codexWebHookDecision(base0("mcp__gilb__other", {})).allow).toBe(false);
    expect(codexWebHookDecision(base0("mcp__gilb__ask_agent_research", {})).allow).toBe(false);
    expect(codexWebHookDecision(base0("mcp__gilb__open_page_x", {})).allow).toBe(false);
    expect(codexWebHookDecision(base0("list_mcp_resources", {})).allow).toBe(false);
    expect(codexWebHookDecision(base0("web", { search_query: [{ q: "a" }] })).allow).toBe(false);
  });
  it("denied: non-object input; name and id are cut and carry no line breaks", () => {
    for (const bad of [null, undefined, "x", 5, [], {}]) expect(codexWebHookDecision(bad).allow).toBe(false);
    const d = codexWebHookDecision(base0("a\nb".repeat(60), {}, { tool_use_id: "i\n".repeat(100) }));
    expect(d.name.length).toBeLessThanOrEqual(80);
    expect(d.name).not.toMatch(/[\r\n]/);
    expect(d.id.length).toBeLessThanOrEqual(120);
    expect(codexWebHookDecision({})).toMatchObject({ name: "?", id: "" });
  });
});

describe("3b. hook mode (node bridge.mjs --codex-web-hook <log>), end to end on the built file", () => {
  const dirs = [];
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-hook-")); dirs.push(d); return d; };
  const run = (args, stdin) => new Promise((resolve) => {
    const proc = spawn(process.execPath, [BUILT, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    proc.stdout.on("data", (c) => (out += c));
    proc.stderr.on("data", (c) => (err += c));
    proc.stdin.on("error", () => undefined);
    proc.on("close", (code) => resolve({ code, out, err }));
    proc.stdin.end(stdin);
  });
  // Codex 0.174: exit 2 with a non-empty stderr blocks whatever stdout holds; a deny must never travel on stdout.
  const isDeny = (r) => r.code === 2 && r.out === "" && r.err.trim().length > 0 && !r.err.trim().includes("\n");
  it("allow: no stdout, exit 0, one log line without query text; and it starts no server (it exits at once)", async () => {
    const log = path.join(tmp(), "hook.log");
    const r = await run(["--codex-web-hook", log], JSON.stringify(REAL.search));
    expect(r.code).toBe(0);
    expect(r.out).toBe("");
    const lines = fs.readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({ v: 1, id: REAL.search.tool_use_id, name: "webrun", allow: true, keys: ["response_length", "search_query"] });
    expect(lines[0]).not.toContain("Example Domain");
  });
  it("deny: exit 2, the reason on stderr, nothing on stdout, a log line without the address", async () => {
    const log = path.join(tmp(), "hook.log");
    const r = await run(["--codex-web-hook", log], JSON.stringify(REAL.open));
    expect(isDeny(r)).toBe(true);
    expect(r.err.trim()).toBe("only a web search is allowed");
    expect(JSON.parse(fs.readFileSync(log, "utf8").trim())).toEqual({ v: 1, id: REAL.open.tool_use_id, name: "webrun", allow: false, keys: ["open", "response_length"] });
    expect(fs.readFileSync(log, "utf8")).not.toContain("example.com");
  });
  it("garbage, empty, over 1 MB, an unwritable log, no log path: all denied", async () => {
    const t = tmp();
    expect(isDeny(await run(["--codex-web-hook", path.join(t, "a.log")], "this is not json {"))).toBe(true);
    expect(isDeny(await run(["--codex-web-hook", path.join(t, "b.log")], ""))).toBe(true);
    expect(isDeny(await run(["--codex-web-hook", path.join(t, "c.log")], JSON.stringify(base0("webrun", { search_query: [{ q: "a" }] }, { pad: "x".repeat(1_100_000) }))))).toBe(true);
    const unwritable = await run(["--codex-web-hook", path.join(t, "no-such-folder", "d.log")], JSON.stringify(REAL.search));
    expect(isDeny(unwritable)).toBe(true);
    expect(unwritable.err.trim()).toBe("the research log could not be written");
    expect(isDeny(await run(["--codex-web-hook"], JSON.stringify(REAL.search)))).toBe(true);
  });
  it("is the first thing main does: no other option is read and no pairing code is printed", async () => {
    const r = await run(["--codex-web-hook", path.join(tmp(), "e.log"), "--port", "1", "--bogus"], JSON.stringify(REAL.search));
    expect(r.code).toBe(0);
    expect(r.out).toBe("");
    expect(r.err).toBe("");
  });
  it.skipIf(process.platform === "win32")("the command string behind a login-shell banner: a deny is exit 2 with the reason on stderr", async () => {
    const t = tmp();
    const command = codexWebHookCommand(process.execPath, BUILT, path.join(t, "h.log"));
    const r = await new Promise((resolve) => {
      const proc = spawn("/bin/sh", ["-c", `echo PROFILE BANNER; ${command}`], { stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      proc.stdout.on("data", (c) => (out += c));
      proc.stderr.on("data", (c) => (err += c));
      proc.stdin.on("error", () => undefined);
      proc.on("close", (code) => resolve({ code, out, err }));
      proc.stdin.end(JSON.stringify(REAL.click));
    });
    expect(r.code).toBe(2);
    expect(r.err.trim()).toBe("only a web search is allowed");
    expect(r.out.trim()).toBe("PROFILE BANNER");
  });
});

describe("codexWebHookCommand quoting (the connector's, copied)", () => {
  it("darwin and linux single quotes; an apostrophe is escaped; win32 double quotes; default is this platform", () => {
    expect(codexWebHookCommand("/usr/local/bin/node", "/Users/a b/bridge.mjs", "/Users/a b/tmp/hook.log", "darwin")).toBe("'/usr/local/bin/node' '/Users/a b/bridge.mjs' --codex-web-hook '/Users/a b/tmp/hook.log'");
    expect(codexWebHookCommand("/usr/bin/node", "/home/o'neil/b.mjs", "/tmp/h.log", "linux")).toBe("'/usr/bin/node' '/home/o'\\''neil/b.mjs' --codex-web-hook '/tmp/h.log'");
    expect(codexWebHookCommand("C:\\Program Files\\nodejs\\node.exe", "C:\\Users\\Ann Lee\\b.mjs", "C:\\Users\\Ann Lee\\Temp\\h.log", "win32")).toBe('"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Ann Lee\\b.mjs" --codex-web-hook "C:\\Users\\Ann Lee\\Temp\\h.log"');
    expect(codexWebHookCommand("/n", "/s", "/l")).toBe(codexWebHookCommand("/n", "/s", "/l", process.platform));
  });
});

describe("codexWebExecArgs (snapshot) and the version and feature checks", () => {
  const input = { dir: "/tmp/run", instructionsPath: "/tmp/run/instr.md", mcpUrl: "http://127.0.0.1:1234/mcp/abc/def", disable: CODEX_DISABLE_FEATURES, hookCommand: "node /tmp/b.mjs --codex-web-hook /tmp/run/hook.log", model: "gpt-x" };
  it("is the hand-off argv with exactly the web changes (full snapshot)", () => {
    const expectedDisable = CODEX_DISABLE_FEATURES.filter((n) => n !== "hooks" && n !== "multi_agent_v2");
    expect(codexWebExecArgs(input)).toEqual([
      "exec", "--json", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--strict-config", "-C", "/tmp/run", "-s", "read-only",
      "-c", 'mcp_servers.gilb.url="http://127.0.0.1:1234/mcp/abc/def"',
      "-c", 'mcp_servers.gilb.default_tools_approval_mode="approve"',
      "-c", "mcp_servers.gilb.startup_timeout_sec=30",
      "-c", "mcp_servers.gilb.tool_timeout_sec=2000",
      "-c", 'model_instructions_file="/tmp/run/instr.md"',
      "-c", 'web_search="cached"',
      ...expectedDisable.flatMap((n) => ["--disable", n]),
      "-m", "gpt-x",
      "--dangerously-bypass-hook-trust",
      "-c", "features.multi_agent_v2.enabled=true",
      "-c", "features.multi_agent_v2.disable_native_tools=true",
      "-c", 'hooks.PreToolUse=[{hooks=[{type="command",command="node /tmp/b.mjs --codex-web-hook /tmp/run/hook.log",onFailure="block"}]}]',
      "-c", "skills.include_instructions=false",
      "-c", "skills.bundled.enabled=false",
      "-c", "project_doc_max_bytes=0",
      "-c", "project_root_markers=[]",
      "-",
    ]);
  });
  it("the plain argv carries web_search disabled; the web argv does not; a plain argv with no web_search pair throws", () => {
    expect(codexExecArgs(input)).toContain('web_search="disabled"');
    expect(codexWebExecArgs(input)).not.toContain('web_search="disabled"');
    expect(() => codexWebArgsFrom(["exec", "-"], input)).toThrow(/web_search/);
  });
  it("the hook blocks on failure; a hook command with quotes and backslashes is escaped as a TOML string", () => {
    const hook = codexWebExecArgs({ ...input, hookCommand: 'a "b" \\c' }).find((a) => a.startsWith("hooks.PreToolUse="));
    expect(hook).toContain('command="a \\"b\\" \\\\c"');
    expect(hook).toContain('onFailure="block"');
  });
  it("version prefix 0.174. and the four feature names", () => {
    expect(CODEX_WEB_VERSION_PREFIX).toBe("0.174.");
    expect(codexWebVersionOk("0.174.0")).toBe(true);
    expect(codexWebVersionOk("0.174.9")).toBe(true);
    for (const bad of ["0.175.0", "0.167.2", "0.17.4", "1.0.174.0", "", undefined, 174]) expect(codexWebVersionOk(bad)).toBe(false);
    const all = ["hooks", "multi_agent_v2", "code_mode_host", "shell_tool", "apps"];
    expect(codexWebFeaturesOk(all)).toBe(true);
    for (const missing of ["hooks", "multi_agent_v2", "code_mode_host", "shell_tool"]) expect(codexWebFeaturesOk(all.filter((n) => n !== missing))).toBe(false);
  });
});

// ====================================================================================================================
describe("4. the reader (codexWebReader) against the hook's own log", () => {
  const HOP = "0123456789abcdef";
  const rec = (name, id = "exec-1", allow = true) => JSON.stringify({ v: 1, id, name, allow, keys: [] }) + "\n";
  const searchItem = (execId, { urls = [], action = { type: "search", query: "q" }, done = true } = {}) => {
    const results = urls.map((url) => ({ type: "text_result", url, title: "t", domain: "d", snippet: "s", ref_id: "r" }));
    const text = `{"id":"item_3","type":"web_search","id":${JSON.stringify(execId)},"query":"q","action":${JSON.stringify(action)}${done ? `,"results":${JSON.stringify(results)}` : ""}}`;
    return { type: done ? "item.completed" : "item.started", item: JSON.parse(text) };
  };
  const mcpItem = (tool, id = "item_4", server = "gilb") => ({ type: "item.started", item: { id, type: "mcp_tool_call", server, tool, arguments: {}, result: null, error: null, status: "in_progress" } });
  const mk = (log = rec("webrun")) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-reader-"));
    dirs.push(d);
    const hookLog = path.join(d, "hook.jsonl");
    if (log !== null) fs.writeFileSync(hookLog, log);
    const addresses = [];
    const r = codexWebReader((a) => addresses.push(a), hookLog, HOP);
    const state = { killed: 0 };
    const progress = { lastText: "", toolCalls: [] };
    return {
      r, addresses, state, hookLog,
      feed: (...events) => events.forEach((e) => r.onEvent(e, progress, () => (state.killed += 1))),
      finish() { this.feed({ type: "turn.completed", usage: {} }); return r.outcome(""); },
    };
  };
  const dirs = [];
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const stoppedWith = (outcome, reason) => expect(outcome).toEqual({ error: `${STOPPED}${reason}.` });

  it("an allowed search gives its http and https result addresses to the callback and the run ends with no text", () => {
    const t = mk();
    t.feed({ type: "thread.started", thread_id: "t" }, searchItem("exec-1", { urls: ["https://a.example/x", "http://b.example/y", "ftp://c.example/z", "javascript:alert(1)"] }));
    expect(t.addresses).toEqual(["https://a.example/x", "http://b.example/y"]);
    expect(t.state.killed).toBe(0);
    expect(t.finish()).toEqual({ text: "" });
  });
  it("a web_search item with no allow record stops the hop, and its addresses are not kept", () => {
    const t = mk(rec("webrun", "exec-other"));
    t.feed(searchItem("exec-1", { urls: ["https://a.example/x"] }));
    expect(t.state.killed).toBe(1);
    expect(t.addresses).toEqual([]);
    stoppedWith(t.finish(), "a web call the guard did not allow");
  });
  it("a mismatched id (the item_N, not the call's id) stops it; so does a deny record, and another tool's record", () => {
    const a = mk(rec("webrun", "item_3"));
    a.feed(searchItem("exec-1"));
    expect(a.state.killed).toBe(1);
    const b = mk(rec("webrun", "exec-1", false));
    b.feed(searchItem("exec-1"));
    expect(b.state.killed).toBe(1);
    const c = mk(rec("mcp__gilb__open_page", "exec-1"));
    c.feed(searchItem("exec-1"));
    expect(c.state.killed).toBe(1);
  });
  it("a search whose action is not a search stops it", () => {
    const t = mk();
    t.feed(searchItem("exec-1", { action: { type: "open_page", url: "https://a.example/" } }));
    expect(t.state.killed).toBe(1);
  });
  it("an mcp_tool_call of another tool, or of another server, stops the hop", () => {
    const a = mk(rec("mcp__gilb__open_page"));
    a.feed(mcpItem("start_helper"));
    expect(a.state.killed).toBe(1);
    stoppedWith(a.finish(), "a tool call the guard did not allow");
    const b = mk(rec("mcp__gilb__open_page"));
    b.feed(mcpItem("open_page", "item_4", "GilbPlatform"));
    expect(b.state.killed).toBe(1);
    const c = mk(rec("mcp__gilb__open_page"));
    c.feed(mcpItem("save_findings"));
    expect(c.state.killed).toBe(1);
  });
  it("open_page and save_findings, one each with one record each, are fine (started and completed count once); a second open_page with one record stops", () => {
    const t = mk(rec("mcp__gilb__open_page", "exec-1") + rec("mcp__gilb__save_findings", "exec-2"));
    t.feed(mcpItem("open_page", "i1"), { ...mcpItem("open_page", "i1"), type: "item.completed" }, mcpItem("save_findings", "i2"));
    expect(t.state.killed).toBe(0);
    t.feed(mcpItem("open_page", "i3"));
    expect(t.state.killed).toBe(1);
  });
  it("an empty hook log with a tool item stops the hop (the guard did not run); a missing log too", () => {
    const a = mk("");
    a.feed(searchItem("exec-1"));
    expect(a.state.killed).toBe(1);
    stoppedWith(a.finish(), "the guard did not run");
    const b = mk("");
    b.feed(mcpItem("open_page"));
    expect(b.state.killed).toBe(1);
    const c = mk(null);
    c.feed(searchItem("exec-1"));
    expect(c.state.killed).toBe(1);
    stoppedWith(c.finish(), "the guard log could not be read");
  });
  it("a command_execution item, a file_change item and any other item type stop the hop; error items stop it except the bypass notice", () => {
    for (const item of [{ id: "i", type: "command_execution", command: "ls" }, { id: "i", type: "file_change", changes: [] }, { id: "i", type: "todo_list" }, { id: "i", type: "collab_tool_call" }]) {
      const t = mk();
      t.feed({ type: "item.started", item });
      expect(t.state.killed).toBe(1);
      stoppedWith(t.finish(), "an item that is not part of a research run");
    }
    const ok = mk();
    ok.feed({ type: "item.completed", item: { id: "e", type: "error", message: BYPASS } }, { type: "error", message: BYPASS });
    expect(ok.state.killed).toBe(0);
    const bad = mk();
    bad.feed({ type: "item.completed", item: { id: "e", type: "error", message: "something else" } });
    expect(bad.state.killed).toBe(1);
  });
  it("turn.failed is an error outcome; no turn.completed is an error outcome; after a stop nothing more is read", () => {
    const f = mk();
    f.feed({ type: "turn.failed", error: { message: "boom" } });
    expect(f.r.outcome("")).toEqual({ error: "Codex: boom" });
    const n = mk();
    expect(n.r.outcome("")).toEqual({ error: "Codex stopped without an answer." });
    const s = mk(rec("webrun", "exec-other"));
    s.feed(searchItem("exec-1"), searchItem("exec-1", { urls: ["https://a.example/x"] }));
    expect(s.state.killed).toBe(1);
    expect(s.addresses).toEqual([]);
  });
  it("the guard log is read fresh: a record that arrives later counts; an allow of a name outside the three is an error even with no tool item", () => {
    const t = mk("");
    t.feed({ type: "turn.started" });
    fs.writeFileSync(t.hookLog, rec("webrun"));
    t.feed(searchItem("exec-1"));
    expect(t.state.killed).toBe(0);
    const w = mk(rec("apply_patch", "exec-9"));
    stoppedWith(w.finish(), "the guard log holds a tool that is not allowed");
  });
});

describe("readHookLog and the own-setup refusal (copied)", () => {
  it("readHookLog: lines, an empty file, a missing file, a bad line, a half-written last line", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-log-"));
    try {
      const f = path.join(d, "l.jsonl");
      fs.writeFileSync(f, "");
      expect(readHookLog(f)).toEqual([]);
      fs.writeFileSync(f, JSON.stringify({ v: 1, id: "a", name: "webrun", allow: true, keys: ["search_query"] }) + "\n");
      expect(readHookLog(f)).toEqual([{ v: 1, id: "a", name: "webrun", allow: true, keys: ["search_query"] }]);
      expect(readHookLog(path.join(d, "none"))).toBeNull();
      fs.writeFileSync(f, "not json\n{}\n");
      expect(readHookLog(f)).toBeNull();
      fs.writeFileSync(f, JSON.stringify({ v: 1, id: "a", name: "webrun", allow: true, keys: [] }) + '\n{"v":1,"id');
      expect(readHookLog(f)).toHaveLength(1);
    } finally {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });
  it("codexResearchOwnSetupRefusal: a hooks.json in the home or the system folder refuses; a global AGENTS.md does not", () => {
    const probe = (files) => (file) => (file in files ? { file: true, size: files[file] } : undefined);
    expect(codexResearchOwnSetupRefusal({ CODEX_HOME: "/h/.codex" }, "linux", probe({}))).toBeUndefined();
    // SEC1 F7: no absolute path with a user name reaches the page: the home folder is written as ~, a path outside it as its file name only. The system folder has no user name and stays.
    expect(codexResearchOwnSetupRefusal({ CODEX_HOME: "/h/.codex", HOME: "/h" }, "linux", probe({ "/h/.codex/hooks.json": 10 }))).toBe("Research on Codex cannot run while your Codex has its own hooks (~/.codex/hooks.json). Use Claude Code for research, or remove those hooks.");
    expect(codexResearchOwnSetupRefusal({ CODEX_HOME: "/Users/kai/.codex", HOME: "/Users/kai" }, "linux", probe({ "/Users/kai/.codex/hooks.json": 10 }))).not.toContain("kai");
    expect(codexResearchOwnSetupRefusal({ CODEX_HOME: "/Volumes/kai-disk/codex", HOME: "/Users/kai" }, "linux", probe({ "/Volumes/kai-disk/codex/hooks.json": 10 }))).toBe("Research on Codex cannot run while your Codex has its own hooks (hooks.json). Use Claude Code for research, or remove those hooks.");
    expect(codexResearchOwnSetupRefusal({ USERPROFILE: "C:\\Users\\kai", CODEX_HOME: "C:\\Users\\kai\\.codex" }, "win32", probe({ "C:\\Users\\kai\\.codex\\hooks.json": 10 }))).toBe("Research on Codex cannot run while your Codex has its own hooks (~\\.codex\\hooks.json). Use Claude Code for research, or remove those hooks.");
    expect(codexResearchOwnSetupRefusal({ CODEX_HOME: "/h/.codex" }, "linux", probe({ "/etc/codex/hooks.json": 1 }))).toContain("/etc/codex/hooks.json");
    expect(codexResearchOwnSetupRefusal({ CODEX_HOME: "/h/.codex" }, "linux", probe({ "/h/.codex/AGENTS.md": 99 }))).toBeUndefined();
  });
});

// ====================================================================================================================
describe("8. the hop runs on its parent's engine, whatever the nested body says (W1b A3: bridge.ts engineParent, ~14232-14236; run selector ~14750)", () => {
  it("a research web turn under a Codex parent that names claude is 400 with a plain sentence, and no codex exec starts; naming codex or nothing runs runCodexWeb", async () => {
    const server = await pageServer(PAGE);
    await startBridge({ env: flowEnv(HAPPY), opts: { researchDeps: fakeDeps(server) } });
    const { parent, call } = await askForResearch(true);
    const named = await openTurn(hopBody(parent, call, { engine: "claude" }));
    expect(named.status).toBe(400);
    expect(named.json).toEqual({ error: "A hand-off runs on its turn's engine." });
    expect(execRows()).toEqual([]);
    // Naming its parent's own engine is fine and runs the Codex hop (one codex exec).
    const ok = await openTurn(hopBody(parent, call, { engine: "codex" }));
    await ok.done;
    expect(evs(ok, "error")).toHaveLength(0);
    expect(evs(ok, "message")[0].payer).toBe("person-codex");
    expect(execRows()).toHaveLength(1);
  });

  it("a research web turn under a Claude parent that names codex is 400 (the check is on the parent's engine, before any web check)", async () => {
    await startBridge({ env: flowEnv(HAPPY) });
    // The parent waits (WAITFOREVER): a parent that answers at once can have ended before the nested request arrives (slow machine), and then that request is the 404 for a turn that is not running.
    const parent = await openTurn({ prompt: "WAITFOREVER hello claude parent" });
    await until(() => parent.turnId);
    const named = await openTurn({ system: "x", prompt: "p", tools: [], web: 1, parentTurnId: parent.turnId, engine: "codex" });
    expect(named.status).toBe(400);
    expect(named.json).toEqual({ error: "A hand-off runs on its turn's engine." });
    expect(execRows()).toEqual([]);
    parent.close();
  });
});

describe("the guard on a whole hop: stops, refusals and the checks before the process", () => {
  const hopError = (hop) => evs(hop, "error")[0]?.message;
  async function roundWith(steps, { env = {}, opts = {}, page = true } = {}) {
    const server = page ? await pageServer(PAGE) : undefined;
    await startBridge({ env: flowEnv(steps, env), opts: { ...(server ? { researchDeps: fakeDeps(server) } : {}), ...opts } });
    const asked = await askForResearch(true);
    const hop = await openTurn(hopBody(asked.parent, asked.call));
    await hop.done;
    return { ...asked, hop };
  }

  it("4. a skipped hook (a search item with no hook record) ends the hop with an error and no findings", async () => {
    const { hop } = await roundWith([{ search: { q: "tower", urls: [A], noHook: true } }, { text: "x" }]);
    expect(hopError(hop)).toBe(`${STOPPED}the guard did not run.`);
    expect(evs(hop, "message")).toHaveLength(0);
  });
  it("4. a skipped hook on the second search only: stopped as a web call the guard did not allow", async () => {
    const { hop } = await roundWith([{ search: { q: "one", urls: [A] } }, { search: { q: "two", urls: [A], noHook: true } }]);
    expect(hopError(hop)).toBe(`${STOPPED}a web call the guard did not allow.`);
    expect(evs(hop, "message")).toHaveLength(0);
  });
  it("4. a command_execution item and a file_change item stop the hop with an error", async () => {
    const a = await roundWith([{ search: { q: "one", urls: [] } }, { command: "ls" }]);
    expect(hopError(a.hop)).toBe(`${STOPPED}an item that is not part of a research run.`);
    expect(evs(a.hop, "message")).toHaveLength(0);
    await bridge.close();
    bridge = undefined;
    const b = await roundWith([{ search: { q: "one", urls: [] } }, { fileChange: true }]);
    expect(hopError(b.hop)).toBe(`${STOPPED}an item that is not part of a research run.`);
  });
  it("4. an mcp_tool_call of another server stops the hop", async () => {
    const { hop } = await roundWith([{ search: { q: "one", urls: [A] } }, { mcp: { tool: "open_page", args: { url: A }, server: "GilbPlatform" } }]);
    expect(hopError(hop)).toBe(`${STOPPED}a tool call the guard did not allow.`);
  });
  it("2. the deny path really blocks: a web open makes no item, the run goes on and the hop answers what it saved", async () => {
    const { hop } = await roundWith([{ webOpen: "https://example.com" }, { search: { q: "tower", urls: [A] } }, { mcp: { tool: "open_page", args: { url: A } } }, { mcp: { tool: "save_findings", args: SAVE } }]);
    expect(evs(hop, "error")).toHaveLength(0);
    expect(evs(hop, "message")[0].content).toBe(FINDINGS);
    expect(hookRows().map((h) => [h.tool, h.allowed])[0]).toEqual(["webrun", false]);
    expect(hookRows().find((h) => !h.allowed).stderr.trim()).toBe("only a web search is allowed");
  });

  it("5. open_page without a matching allow record is refused for a Codex hop: no page is fetched, and no findings are kept", async () => {
    pageHits = 0;
    const { hop } = await roundWith([{ search: { q: "tower", urls: [A] } }, { mcp: { tool: "open_page", args: { url: A }, noHook: true } }, { mcp: { tool: "save_findings", args: SAVE, noHook: true } }]);
    expect(mcpRows()[0]).toMatchObject({ tool: "open_page", isError: true });
    expect(mcpRows()[0].text).toBe("This call was not allowed by the research guard, so nothing was done.");
    expect(pageHits).toBe(0);
    // The reader also stops the hop at that item (no allow record): the page shows an error and no findings.
    expect(hopError(hop)).toContain(STOPPED);
    expect(evs(hop, "message")).toHaveLength(0);
  });
  it("5. a call with no callId, and a callId that is another record (the search's), are refused: nothing is opened and nothing is saved", async () => {
    pageHits = 0;
    const { hop } = await roundWith([
      { search: { q: "tower", urls: [A] } },
      { mcp: { tool: "open_page", args: { url: A }, noCallId: true } },
      { mcp: { tool: "open_page", args: { url: A }, callId: "exec-fake-1" } }, // the search's record, not this tool's
    ]);
    const m = mcpRows();
    expect(m[0].isError).toBe(true);
    expect(m[0].text).toContain("research guard");
    expect(m[1].isError).toBe(true);
    expect(pageHits).toBe(0);
    // The hook allowed both calls, so the reader has nothing to stop; the bridge's guard refused them, so nothing was opened and nothing was saved: the hop answers "no findings".
    expect(hopError(hop)).toBeUndefined();
    expect(JSON.parse(evs(hop, "message")[0].content)).toMatchObject({ answered: "no", findings: [], opened: [] });
  });
  it("5. a Claude hop is unchanged: no guard, no callId needed (the Claude research tests run untouched; this asserts the branch)", async () => {
    // A Claude web hop never carries codexGuard; webToolCall only asks for it when turn.engine is codex. The proof is the unchanged Claude suite (researchTurn.test.mjs, researchOpenPage.test.mjs).
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(text).toContain('if (turn.engine === "codex") {\n      const refusal = codexWebGuardRefusal(web, name, params);');
  });

  it("6. Codex 0.167: the 0.174 sentence, and no codex exec is started", async () => {
    const { hop } = await roundWith(HAPPY, { env: { FAKE_CODEX_DOCTOR_VERSION: "0.167.2" } });
    expect(hopError(hop)).toBe("Research on Codex needs Codex 0.174 or newer (this computer has 0.167.2). Update Codex, or use Claude Code for research.");
    expect(execRows()).toEqual([]);
    expect(evs(hop, "message")).toHaveLength(0);
  });
  it("6. the person's own Codex hook setup (hooks.json in the Codex home): the refusal, before doctor and before any process", async () => {
    const server = await pageServer(PAGE);
    await startBridge({ env: flowEnv(HAPPY), opts: { researchDeps: fakeDeps(server) } });
    fs.writeFileSync(path.join(dir, "codex-home", "hooks.json"), "{}");
    const asked = await askForResearch(true);
    const hop = await openTurn(hopBody(asked.parent, asked.call));
    await hop.done;
    // A path under the person's home folder is shown with `~` (SEC1 F7); a Windows runner's temp folder lies under it, so there the file's place is shown that way and the name is the same.
    expect(hopError(hop)).toMatch(/^Research on Codex cannot run while your Codex has its own hooks \((?:~[\\/].*[\\/])?hooks\.json\)\. Use Claude Code for research, or remove those hooks\.$/);
    expect(hopError(hop)).not.toContain(dir);
    expect(rows().filter((r) => ["doctor", "features", "exec"].includes(r.event))).toEqual([]);
  });
  it("6. a Codex that is not signed in with ChatGPT, one whose feature list has no hooks, and a doctor that fails: refused, no codex exec", async () => {
    const a = await roundWith(HAPPY, { env: { FAKE_CODEX_AUTH_MODE: "apikey" } });
    expect(hopError(a.hop)).toBe("Codex is not signed in with ChatGPT, so the hand-off was stopped. Run: codex login and choose Sign in with ChatGPT.");
    expect(execRows()).toEqual([]);
    await bridge.close();
    bridge = undefined;
    const b = await roundWith(HAPPY, { env: { FAKE_CODEX_FEATURES_NOHOOKS: "1" } });
    expect(hopError(b.hop)).toBe("This Codex version's feature list is not one the bridge knows, so the hand-off was stopped.");
    await bridge.close();
    bridge = undefined;
    const c = await roundWith(HAPPY, { env: { FAKE_CODEX_DOCTOR_FAIL: "1" } });
    expect(hopError(c.hop)).toBe("Could not run codex doctor, so the hand-off was stopped.");
    expect(execRows()).toEqual([]);
  });

  it("hello: the Codex entry says research is available only when Codex is ready (0.174, ChatGPT) and research is not switched off; the Claude entry is unchanged", async () => {
    await startBridge();
    const hello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    const codex = async () => {
      const body = await until(async () => {
        const h = await hello();
        const e = h.engines?.find((x) => x.id === "codex");
        return e && !e.checking ? h : null;
      });
      return body;
    };
    const ready = await codex();
    expect(ready.engines.find((e) => e.id === "codex")).toMatchObject({ ready: true, version: "0.174.0", research: true });
    expect(ready.webHop).toBe(1);
    expect("research" in ready.engines.find((e) => e.id === "claude")).toBe(false);
    await bridge.close();
    bridge = undefined;
    await startBridge({ env: { FAKE_CODEX_ACCOUNT: "apiKey" } });
    expect((await codex()).engines.find((e) => e.id === "codex")).toMatchObject({ ready: false, research: false });
    await bridge.close();
    bridge = undefined;
    await startBridge({ opts: { noWeb: true } });
    const off = await codex();
    expect(off.engines.find((e) => e.id === "codex")).toMatchObject({ ready: true, research: false });
    expect("webHop" in off).toBe(false);
    await bridge.close();
    bridge = undefined;
    await startBridge({ env: { FAKE_CODEX_VERSION: "0.173.9" } });
    expect((await codex()).engines.find((e) => e.id === "codex").research).toBe(false);
  });
});

// ====================================================================================================================
describe("7. Stop during a Codex hop kills its process", () => {
  it("POSIX: the stop button (the chat turn's cancel) ends the hop's codex exec (SIGTERM to its group), and the folder is gone", async (ctx) => {
    if (process.platform === "win32") ctx.skip();
    await startBridge({ env: flowEnv([{ search: { q: "tower", urls: [] } }, { wait: true }]) });
    const asked = await askForResearch(true);
    const hop = await openTurn(hopBody(asked.parent, asked.call));
    await until(() => hop.turnId && execRows().length === 1 && hookRows().length === 1);
    const pid = execRows()[0].pid;
    expect(alive(pid)).toBe(true);
    // The page's Stop is the chat turn's: it ends the turn and every hand-off under it (a nested turn is not cancelled by its own id).
    expect((await api("/v1/turn/cancel", { turnId: asked.parent.turnId })).json).toEqual({ cancelled: true });
    await until(() => rows().some((r) => r.event === "sigterm" && r.pid === pid));
    await until(() => !alive(pid));
    await hop.done;
    await until(() => !fs.existsSync(execRows()[0].cwd));
  });

  it("win32 branch: the stop asks taskkill /PID <the exec's pid> /T /F (the seam kills the pid, as S4)", async (ctx) => {
    if (process.platform === "win32") ctx.skip();
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-win-hop-"));
    const starter = path.join(scratch, "starter.sh");
    fs.writeFileSync(starter, `#!/bin/sh\nshift\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_CODEX)} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(starter, 0o755);
    const kills = [];
    const execFile = (file, args, _opts, cb) => {
      kills.push({ file, args: [...args] });
      const asked = Number(args?.[1]);
      if (Number.isInteger(asked)) { try { process.kill(asked, "SIGKILL"); } catch { /* already gone */ } }
      if (typeof cb === "function") cb(null);
    };
    const winPath = path.win32.resolve(FAKE_CODEX);
    const origStat = fs.statSync;
    const origAccess = fs.accessSync;
    fs.statSync = function (p, ...args) { return origStat.call(fs, p === winPath ? FAKE_CODEX : p, ...args); };
    fs.accessSync = function (p, ...args) { return origAccess.call(fs, p === winPath ? FAKE_CODEX : p, ...args); };
    try {
      await startBridge({ env: flowEnv([{ search: { q: "tower", urls: [] } }, { wait: true }]), opts: { platformOpts: { platform: "win32", execFile, nodePath: starter } } });
      const asked = await askForResearch(true);
      const hop = await openTurn(hopBody(asked.parent, asked.call));
      await until(() => hop.turnId && execRows().length === 1);
      const pid = execRows()[0].pid;
      expect(typeof pid).toBe("number");
      expect((await api("/v1/turn/cancel", { turnId: asked.parent.turnId })).json).toEqual({ cancelled: true });
      const askedForThisPid = () => kills.some((k) => String(k.file).endsWith(`${path.win32.sep}taskkill.exe`) && k.args[0] === "/PID" && k.args[1] === String(pid) && k.args.includes("/T") && k.args.includes("/F"));
      await until(askedForThisPid);
      await hop.done;
    } finally {
      fs.statSync = origStat;
      fs.accessSync = origAccess;
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  it("the time limit ends the hop and answers what it saved (the same limit as a Claude hop)", async () => {
    const server = await pageServer(PAGE);
    await startBridge({
      env: flowEnv([{ search: { q: "tower", urls: [A] } }, { mcp: { tool: "open_page", args: { url: A } } }, { mcp: { tool: "save_findings", args: SAVE } }, { wait: true }]),
      opts: { webMaxMs: 1500, researchDeps: fakeDeps(server) },
    });
    const asked = await askForResearch(true);
    const hop = await openTurn(hopBody(asked.parent, asked.call));
    await hop.done;
    expect(evs(hop, "error")).toHaveLength(0);
    expect(evs(hop, "message")[0].content).toBe(FINDINGS);
    const pid = execRows()[0].pid;
    await until(() => !alive(pid));
  });
});
