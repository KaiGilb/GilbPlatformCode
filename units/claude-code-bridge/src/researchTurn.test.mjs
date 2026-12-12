// @vitest-environment node
// The research hand-off in the bridge (Agents.Internet B2): the brief gate with the person's card, the copy guard per pairing, the nested web turn
// (argv, start check, stream, bridge-served open_page and save_findings, findings-only answer, time limit), the switch and hello.
// Hermetic: the stand-in `claude` (fake-claude.mjs, WEBFLOW steps). The real CLI's WebSearch result shape is NOT proven here: the fake emits the
// shape the connector's reader reads (tool_use_result.results[].content[].url), copied from the connector's own fake.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, parseCli, FINDINGS_NOTE } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { readJsonLines } from "./testJsonLines.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const PUBLIC = "93.184.216.34";

let dir;
let logFile;
let bridge;
let base;
let servers = [];
const opened = []; // streams to close

async function start({ env = {}, ...bridgeOpts } = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-research-")));
  logFile = path.join(dir, "claude.log");
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE,
    allowedOrigins: [APP],
    workDir: path.join(dir, "work"),
    home: dir,
    workspace: ws,
    codeEnvExtraPrefixes: ["FAKE_"],
    codePlatform: "darwin",
    env: { ...process.env, FAKE_CLAUDE_LOG: logFile, ...env },
    ...bridgeOpts,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
}
afterEach(async () => {
  for (const o of opened.splice(0)) await o.close();
  await bridge?.close();
  bridge = undefined;
  for (const s of servers.splice(0)) {
    s.closeAllConnections?.();
    await new Promise((r) => s.close(r));
  }
  if (dir) await removeTestDir(dir);
});

async function pair() {
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  return (await res.json()).secret;
}
// The fake Claude appends one JSON line at a time while a test polls this file from `until`: readJsonLines skips only a half-written last line and is strict about any other bad line.
const logAll = () => readJsonLines(logFile);
const runs = () => logAll().filter((r) => r.event === "run");
const logRows = (event) => logAll().filter((r) => r.event === event);
const until = async (fn, what, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for ${what}`);
};

/** Opens a turn and reads its stream in the background. A non-200 comes back with its JSON body and no events. */
async function openTurn(secret, body) {
  const events = [];
  const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify(body) });
  if (res.status !== 200) return { status: res.status, events, body: await res.json().catch(() => null), close: async () => {}, done: Promise.resolve() };
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const pump = (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true }));
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const blk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /event: (.*)/.exec(blk)?.[1];
        const data = /data: (.*)/.exec(blk)?.[1];
        if (ev && data) events.push([ev, JSON.parse(data)]);
      }
    }
  })();
  const t = {
    status: 200,
    events,
    done: pump,
    close: async () => {
      await reader.cancel().catch(() => undefined);
      await pump.catch(() => undefined);
    },
  };
  opened.push(t);
  return t;
}
const evs = (t, name) => t.events.filter((e) => e[0] === name).map((e) => e[1]);
const rpc = (url, msg) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", ...msg }) });
const mcpCall = async (url, name, args, id = 5) => (await (await rpc(url, { id, method: "tools/call", params: { name, arguments: args } })).json());
const errText = (r) => (r.result?.isError ? r.result.content[0].text : null);
const mcpUrlOf = (run) => JSON.parse(run.argv[run.argv.indexOf("--mcp-config") + 1]).mcpServers.gilb.url;

const TOOLS = [
  { name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } },
  { name: "run_named_role", description: "d", inputSchema: { type: "object", properties: {} } },
  { name: "ask_agent_research", description: "d", inputSchema: { type: "object", properties: {} } },
];
const GOOD = { question: "What are typical lead times for solar panel imports into Norway?", purpose: "General background for a planning note" };

/** A chat turn that waits forever, as a page would have started it. */
async function openParent(secret, extra = {}, marker = "P1") {
  const parent = await openTurn(secret, { system: "s", tools: TOOLS, prompt: `WAITFOREVER ${marker}`, ...extra });
  await until(() => parent.events.some((e) => e[0] === "start") && runs().some((r) => r.prompt.includes(`WAITFOREVER ${marker}`)), "the parent turn to start");
  const turnId = parent.events.find((e) => e[0] === "start")[1].turnId;
  const run = runs().find((r) => r.prompt.includes(`WAITFOREVER ${marker}`));
  return Object.assign(parent, { turnId, mcpUrl: mcpUrlOf(run), secret });
}
const answerApproval = (secret, turnId, id, allow, scope) =>
  fetch(`${base}/v1/approval`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId, id, allow, ...(scope ? { scope } : {}) }) });
/** The page answers the platform's call. */
const toolResult = (secret, turnId, id, result) =>
  fetch(`${base}/v1/tool-result`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId, id, result }) });

/** Relays a list_vaults call and answers it with `text` (the platform's answer, which the guard must remember). */
async function platformAnswer(parent, text, id = 90) {
  const before = evs(parent, "tool_request").length;
  const p = mcpCall(parent.mcpUrl, "list_vaults", {}, id);
  await until(() => evs(parent, "tool_request").length > before, "the list_vaults request");
  const req = evs(parent, "tool_request").at(-1);
  expect((await toolResult(parent.secret, parent.turnId, req.id, text)).status).toBe(200);
  await p;
}
/** Sends a research call, answers the approval card with `allow`, and returns what the model gets (and the tool_request, when relayed). */
async function researchCall(parent, brief, allow, id = 7) {
  const before = evs(parent, "approval_request").length;
  const reply = mcpCall(parent.mcpUrl, "ask_agent_research", brief, id);
  if (allow === undefined) return { reply };
  await until(() => evs(parent, "approval_request").length > before, "the approval card");
  const card = evs(parent, "approval_request").at(-1);
  await answerApproval(parent.secret, parent.turnId, card.id, allow);
  return { card, reply };
}
/** A parent whose research call is approved and relayed: returns its call id. */
async function approvedResearch(secret, marker = "P1") {
  const parent = await openParent(secret, {}, marker);
  const { reply } = await researchCall(parent, GOOD, true);
  void reply;
  await until(() => evs(parent, "tool_request").some((r) => r.name === "ask_agent_research"), "the relayed research call");
  const callId = evs(parent, "tool_request").find((r) => r.name === "ask_agent_research").id;
  return { parent, callId };
}
const hopBody = (parent, callId, extra = {}) => ({ system: "You are Agent.Research.", prompt: "echo", tools: [], web: 1, parentTurnId: parent.turnId, ...(callId ? { parentCallId: callId } : {}), ...extra });
const flow = (steps) => `WEBFLOW:${JSON.stringify(steps)}`;
const WEB_INIT = ["WebSearch", "mcp__gilb__open_page", "mcp__gilb__save_findings"];
const webEnv = { FAKE_INIT_TOOLS: JSON.stringify(WEB_INIT) };
const webRuns = () => runs().filter((r) => r.prompt.startsWith("WEBFLOW:") || r.argv.includes("WebSearch"));
const flagValue = (argv, flag) => argv[argv.indexOf(flag) + 1];

describe("the brief gate (a chat turn's ask_agent_research call)", () => {
  it("a bad brief is a tool error: nothing relayed, no card", async () => {
    await start();
    const parent = await openParent(await pair());
    const r = await mcpCall(parent.mcpUrl, "ask_agent_research", { question: "x" });
    expect(errText(r)).toBe("purpose must be text.");
    expect(errText(await mcpCall(parent.mcpUrl, "ask_agent_research", "not an object"))).toBe("The brief must be an object.");
    expect(errText(await mcpCall(parent.mcpUrl, "ask_agent_research", { ...GOOD, extra: 1 }))).toBe("The brief has only question, purpose, mustHave and mustAvoid.");
    expect(evs(parent, "tool_request")).toHaveLength(0);
    expect(evs(parent, "approval_request")).toHaveLength(0);
  });

  it("a brief that copies 6 words of an earlier platform answer in the same pairing is refused as copied: nothing relayed, no card", async () => {
    await start();
    const parent = await openParent(await pair());
    await platformAnswer(parent, "The vault holds the quarterly turbine inspection backlog for Hammerfest, owner Ingrid Solheim, closing soon");
    const r = await mcpCall(parent.mcpUrl, "ask_agent_research", { question: "What is the quarterly turbine inspection backlog for Hammerfest like?", purpose: "General background" });
    const text = errText(r);
    expect(text).toContain("(copied)");
    expect(text).toContain("the quarterly turbine inspection backlog for");
    expect(evs(parent, "tool_request").filter((q) => q.name === "ask_agent_research")).toHaveLength(0);
    expect(evs(parent, "approval_request")).toHaveLength(0);
  });

  it("a good brief asks the person with the whole brief in the summary (no detail), notice and scope once only; no answers no and nothing is relayed", async () => {
    await start();
    const parent = await openParent(await pair());
    const brief = { ...GOOD, mustHave: ["a price per kilowatt", "a year"], mustAvoid: ["forum posts"] };
    const { card, reply } = await researchCall(parent, brief, false);
    expect(card.tool).toBe("ask_agent_research");
    expect(card.summary).toBe(`Search the web for: ${GOOD.question}\nPurpose: ${GOOD.purpose}\nMust have: a price per kilowatt; a year\nMust avoid: forum posts`);
    expect("detail" in card).toBe(false);
    expect(card.notice).toBe("Only this text leaves for the web. Check that nothing private is in it.");
    expect(card.scopes).toEqual(["once"]);
    expect(errText(await reply)).toBe("The person did not allow this search.");
    expect(evs(parent, "tool_request")).toHaveLength(0);
  });

  it("the summary leaves out an empty Must have / Must avoid line", async () => {
    await start();
    const parent = await openParent(await pair());
    const { card } = await researchCall(parent, GOOD, false);
    expect(card.summary).toBe(`Search the web for: ${GOOD.question}\nPurpose: ${GOOD.purpose}`);
    expect("detail" in card).toBe(false);
  });

  it("a MAXIMUM brief (300 / 200 / 3x100 / 3x100) is asked whole in the summary, with no detail (a detail over 200 was dropped by the page client)", async () => {
    await start();
    const parent = await openParent(await pair());
    const fill = (n, seed) => {
      const w = ["river", "stone", "garden", "window", "market", "harbour", "forest", "bridge", "candle", "meadow", "winter", "copper"];
      let t = "";
      for (let i = seed; t.length < n; i++) t += `${w[i % w.length]} `;
      return t.slice(0, n).replace(/ $/, "x");
    };
    const brief = { question: fill(300, 0), purpose: fill(200, 3), mustHave: [fill(100, 1), fill(100, 4), fill(100, 7)], mustAvoid: [fill(100, 2), fill(100, 5), fill(100, 8)] };
    expect(brief.question).toHaveLength(300);
    const { card } = await researchCall(parent, brief, false);
    expect(card.summary).toBe(`Search the web for: ${brief.question}\nPurpose: ${brief.purpose}\nMust have: ${brief.mustHave.join("; ")}\nMust avoid: ${brief.mustAvoid.join("; ")}`);
    expect(card.summary.length).toBeGreaterThan(200);
    expect("detail" in card).toBe(false);
  });

  it("a text that cannot be shown whole (a combining mark that stays) is a tool error and never asked", async () => {
    await start();
    const parent = await openParent(await pair());
    const r = await mcpCall(parent.mcpUrl, "ask_agent_research", { question: "What is a price⃝ per kilowatt in Norway?", purpose: "General background" });
    expect(errText(r)).toContain("hidden or control characters");
    expect(evs(parent, "approval_request")).toHaveLength(0);
    expect(evs(parent, "tool_request")).toHaveLength(0);
  });

  it("an unanswered card (the approval time runs out) is a tool error and nothing is relayed", async () => {
    await start({ approvalWaitMs: 150 });
    const parent = await openParent(await pair());
    const { reply } = await researchCall(parent, GOOD, undefined);
    expect(errText(await reply)).toBe("The person did not allow this search.");
    expect(evs(parent, "tool_request")).toHaveLength(0);
  });

  it("yes relays the call as a tool_request with exactly the brief shown, and a web turn can then open for it", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const req = evs(parent, "tool_request").find((r) => r.id === callId);
    expect(req.name).toBe("ask_agent_research");
    expect(JSON.parse(req.arguments)).toEqual(GOOD);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([]) }));
    expect(web.status).toBe(200);
    await web.done;
    expect(evs(web, "message")).toHaveLength(1);
  });

  it("the flag that lets a web turn open is set in one place only (the gate)", () => {
    const built = fs.readFileSync(path.join(HERE, "..", "bridge", "bridge.mjs"), "utf8");
    expect(built.match(/research: true/g)).toHaveLength(1);
    expect(built.match(/RESEARCH_TOOL_NAME, JSON\.stringify\(gate\.brief\), id, true, space\)/g)).toHaveLength(1);
  });
});

describe("research is refused where it is not offered", () => {
  const NOT = "Research is not available in this chat.";
  it("a code turn is refused: nothing relayed, no card", async () => {
    await start();
    const secret = await pair();
    const code = await openTurn(secret, { system: "s", tools: TOOLS, prompt: "WAITFOREVER CODE", mode: "code" });
    await until(() => runs().some((r) => r.prompt.includes("WAITFOREVER CODE")), "the code turn");
    const codeUrl = mcpUrlOf(runs().find((r) => r.prompt.includes("WAITFOREVER CODE")));
    expect(errText(await mcpCall(codeUrl, "ask_agent_research", GOOD))).toBe(NOT);
    expect(evs(code, "tool_request")).toHaveLength(0);
    expect(evs(code, "approval_request")).toHaveLength(0);
  });

  it("a nested turn is refused", async () => {
    await start();
    const secret = await pair();
    const parent = await openParent(secret);
    const nested = await openTurn(secret, { system: "You are Agent.X.", tools: TOOLS, prompt: "WAITFOREVER NESTED", parentTurnId: parent.turnId });
    await until(() => runs().some((r) => r.prompt.includes("WAITFOREVER NESTED")), "the nested turn");
    const url = mcpUrlOf(runs().find((r) => r.prompt.includes("WAITFOREVER NESTED")));
    expect(errText(await mcpCall(url, "ask_agent_research", GOOD))).toBe(NOT);
    expect(evs(nested, "tool_request")).toHaveLength(0);
    expect(evs(nested, "approval_request")).toHaveLength(0);
    expect(evs(parent, "tool_request")).toHaveLength(0);
  });

  it("research switched off (noWeb, or GILB_NO_WEB=1): refused, nothing relayed, no card", async () => {
    for (const cfg of [{ noWeb: true }, { env: { GILB_NO_WEB: "1" } }]) {
      await start(cfg);
      const parent = await openParent(await pair());
      expect(errText(await mcpCall(parent.mcpUrl, "ask_agent_research", GOOD))).toBe(NOT);
      expect(evs(parent, "tool_request")).toHaveLength(0);
      expect(evs(parent, "approval_request")).toHaveLength(0);
      await parent.close();
      await bridge.close();
      await removeTestDir(dir);
      dir = undefined;
    }
  });
});

describe("the copy guard is per pairing", () => {
  it("an answer remembered under pairing A does not refuse the same brief under pairing B", async () => {
    await start();
    const a = await openParent(await pair(), {}, "PA");
    const b = await openParent(await pair(), {}, "PB");
    await platformAnswer(a, "The vault holds the quarterly turbine inspection backlog for Hammerfest, owner Ingrid Solheim, closing soon");
    const brief = { question: "What is the quarterly turbine inspection backlog for Hammerfest like?", purpose: "General background" };
    const forA = await mcpCall(a.mcpUrl, "ask_agent_research", brief);
    expect(errText(forA)).toContain("(copied)");
    const { card } = await researchCall(b, brief, false);
    expect(card.summary).toBe(`Search the web for: ${brief.question}\nPurpose: ${brief.purpose}`);
  });

  it("a hop's answer is remembered too (every answer at /v1/tool-result)", async () => {
    await start();
    const secret = await pair();
    const parent = await openParent(secret);
    const p = mcpCall(parent.mcpUrl, "run_named_role", { role: "R", task: "t" }, 61);
    await until(() => evs(parent, "tool_request").length > 0, "the hand-off request");
    const id = evs(parent, "tool_request")[0].id;
    await toolResult(secret, parent.turnId, id, JSON.stringify({ answer: "The reactor coolant loop pressure limit stays at sixteen megapascals during outages" }));
    await p;
    const r = await mcpCall(parent.mcpUrl, "ask_agent_research", { question: "Is the reactor coolant loop pressure limit stays at sixteen megapascals typical?", purpose: "General background" });
    expect(errText(r)).toContain("(copied)");
  });
});

describe("POST /v1/turn with web", () => {
  it("every known-bad request is refused and starts no claude", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    // a run_named_role call (not research)
    void mcpCall(parent.mcpUrl, "run_named_role", { role: "R", task: "t" }, 62);
    await until(() => evs(parent, "tool_request").some((r) => r.name === "run_named_role"), "the role call");
    const roleId = evs(parent, "tool_request").find((r) => r.name === "run_named_role").id;
    const png = { mediaType: "image/png", data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(56)]).toString("base64") };
    const before = runs().length;
    const cases = [
      ["web 2", hopBody(parent, callId, { web: 2 }), 400, "web is not valid."],
      ['web "1"', hopBody(parent, callId, { web: "1" }), 400, "web is not valid."],
      ["web true", hopBody(parent, callId, { web: true }), 400, "web is not valid."],
      ["web 0", hopBody(parent, callId, { web: 0 }), 400, "web is not valid."],
      ["web without a parent", { ...hopBody(parent, callId), parentTurnId: undefined }, 400, "A web turn needs the turn that asked for it."],
      ["web without parentCallId", hopBody(parent, undefined), 409, "The call that asked for this hand-off is no longer waiting."],
      ["web for a run_named_role call", hopBody(parent, roleId), 409, "The call that asked for this hand-off is no longer waiting."],
      ["web for an unknown call", hopBody(parent, "0123456789abcdef"), 409, "The call that asked for this hand-off is no longer waiting."],
      ["tools not empty", hopBody(parent, callId, { tools: TOOLS }), 400, "A web turn takes no tools."],
      ["tools missing", { ...hopBody(parent, callId), tools: undefined }, 400, "A web turn takes no tools."],
      ["code mode", hopBody(parent, callId, { mode: "code" }), 400, "A web turn cannot be a code turn."],
      ["images", hopBody(parent, callId, { images: [png] }), 400, "A hand-off cannot carry pictures."],
      ["a turn that is not the parent's pairing", hopBody({ turnId: "ffffffffffffffff" }, callId), 404, "The turn that asked for this hand-off is not running."],
    ];
    for (const [name, body, status, error] of cases) {
      const r = await openTurn(secret, body);
      expect([name, r.status, r.body?.error]).toEqual([name, status, error]);
    }
    // a nested turn WITHOUT web for the approved research call
    const plain = await openTurn(secret, { system: "You are Agent.X.", tools: [], prompt: "echo", parentTurnId: parent.turnId, parentCallId: callId });
    expect(plain.status).toBe(409);
    expect(plain.body).toEqual({ error: "The call that asked for this hand-off is no longer waiting." });
    expect(runs().length).toBe(before);
  });

  it("web with research off is refused", async () => {
    await start({ noWeb: true });
    const secret = await pair();
    const parent = await openParent(secret);
    void mcpCall(parent.mcpUrl, "run_named_role", { role: "R", task: "t" }, 62);
    await until(() => evs(parent, "tool_request").length > 0, "a call");
    const before = runs().length;
    const r = await openTurn(secret, hopBody(parent, evs(parent, "tool_request")[0].id));
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: "Research is not available in this chat." });
    expect(runs().length).toBe(before);
  });

  it("a second web turn for the same call is refused while the first runs", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const first = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ wait: true }]) }));
    await until(() => first.events.some((e) => e[0] === "start"), "the web turn");
    const second = await openTurn(secret, hopBody(parent, callId, { prompt: flow([]) }));
    expect(second.status).toBe(409);
    expect(second.body.error).toBe("A search is already running for this call.");
  });

  it("a normal run_named_role hand-off is unchanged: the same argv and environment as before research existed", async () => {
    await start();
    const secret = await pair();
    const parent = await openParent(secret);
    void mcpCall(parent.mcpUrl, "run_named_role", { role: "R", task: "t" }, 62);
    await until(() => evs(parent, "tool_request").length > 0, "the role call");
    const id = evs(parent, "tool_request")[0].id;
    const nested = await openTurn(secret, { system: "You are Agent.Outcome.", tools: [], prompt: "the task", parentTurnId: parent.turnId, parentCallId: id });
    await nested.done;
    expect(evs(nested, "message")[0].content).toBe("echo: the task");
    const run = runs().find((r) => r.prompt === "the task");
    const cfg = flagValue(run.argv, "--mcp-config");
    expect(run.argv).toEqual([
      "-p", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config", "--mcp-config", cfg, "--allowedTools", "mcp__gilb",
      "--permission-mode", "dontAsk", "--disable-slash-commands", "--restricted", "--system-prompt", "You are Agent.Outcome.", "--system-prompt-snapshot", "off",
      "--session-id", run.argv.at(-1),
    ]);
    expect(run.disableMds).toBeUndefined();
  });
});

describe("the web turn's process", () => {
  it("runs Claude Code with exactly WebSearch and the bridge's gilb server, restricted, never resumed, with CLAUDE.md files off", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { system: "You are Agent.Research.", prompt: flow([]) }));
    await web.done;
    const run = webRuns()[0];
    expect(flagValue(run.argv, "--tools")).toBe("WebSearch");
    expect(flagValue(run.argv, "--allowedTools")).toBe("mcp__gilb,WebSearch");
    expect(flagValue(run.argv, "--permission-mode")).toBe("dontAsk");
    expect(run.argv).toContain("--restricted");
    expect(run.argv).toContain("--strict-mcp-config");
    expect(run.argv).toContain("--disable-slash-commands");
    expect(run.argv).not.toContain("--resume");
    expect(run.argv).toContain("--session-id");
    expect(flagValue(run.argv, "--system-prompt")).toBe("You are Agent.Research.");
    const cfg = JSON.parse(flagValue(run.argv, "--mcp-config"));
    expect(Object.keys(cfg.mcpServers)).toEqual(["gilb"]);
    expect(cfg.mcpServers.gilb.type).toBe("http");
    expect(run.disableMds).toBe("1");
    // the same as the plain hand-off except those two values
    const plain = [
      "-p", "--output-format", "stream-json", "--verbose", "--tools", "WebSearch", "--strict-mcp-config", "--mcp-config", flagValue(run.argv, "--mcp-config"), "--allowedTools", "mcp__gilb,WebSearch",
      "--permission-mode", "dontAsk", "--disable-slash-commands", "--restricted", "--system-prompt", "You are Agent.Research.", "--system-prompt-snapshot", "off",
      "--session-id", run.argv.at(-1),
    ];
    expect(run.argv).toEqual(plain);
  });

  it("inherits the parent's model and effort like any nested turn", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const parent = await openParent(secret, { model: "sonnet", effort: "high" });
    const { reply } = await researchCall(parent, GOOD, true);
    void reply;
    await until(() => evs(parent, "tool_request").length > 0, "the call");
    const web = await openTurn(secret, hopBody(parent, evs(parent, "tool_request")[0].id, { prompt: flow([]) }));
    await web.done;
    const run = webRuns()[0];
    expect(flagValue(run.argv, "--model")).toBe("sonnet");
    expect(flagValue(run.argv, "--effort")).toBe("high");
  });
});

describe("a research turn that names its own model (0.5.9)", () => {
  it("its own model wins over the parent's (--model haiku under a sonnet parent); a bad model is a 400 and nothing starts", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const parent = await openParent(secret, { model: "sonnet" });
    const { reply } = await researchCall(parent, GOOD, true);
    void reply;
    await until(() => evs(parent, "tool_request").length > 0, "the call");
    const callId = evs(parent, "tool_request")[0].id;
    const bad = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify(hopBody(parent, callId, { prompt: flow([]), model: "nope" })) });
    expect([bad.status, await bad.json()]).toEqual([400, { error: "That model is not allowed." }]);
    expect(webRuns()).toHaveLength(0);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([]), model: "haiku" }));
    await web.done;
    expect(flagValue(webRuns()[0].argv, "--model")).toBe("haiku");
  });
});

describe("the start check", () => {
  const STOP = "The web search could not start safely, so it was stopped.";
  const cases = [
    ["an extra tool WebFetch", { FAKE_INIT_TOOLS: JSON.stringify([...WEB_INIT, "WebFetch"]) }],
    ["an extra tool Bash", { FAKE_INIT_TOOLS: JSON.stringify([...WEB_INIT, "Bash"]) }],
    ["a missing tool", { FAKE_INIT_TOOLS: JSON.stringify(["WebSearch", "mcp__gilb__open_page"]) }],
    ["a tool twice in place of another", { FAKE_INIT_TOOLS: JSON.stringify(["WebSearch", "WebSearch", "mcp__gilb__open_page"]) }],
    ["a tool of another server", { FAKE_INIT_TOOLS: JSON.stringify(["WebSearch", "mcp__gilb__open_page", "mcp__other__save_findings"]) }],
    ["a second MCP server", { FAKE_INIT_SERVERS: JSON.stringify([{ name: "gilb", status: "connected" }, { name: "other", status: "connected" }]), ...webEnv }],
    ["a server of another name", { FAKE_INIT_SERVERS: JSON.stringify([{ name: "other", status: "connected" }]), ...webEnv }],
    ["no server", { FAKE_INIT_SERVERS: JSON.stringify([]), ...webEnv }],
    ["no tools list", { FAKE_INIT_TOOLS: "omit" }],
  ];
  for (const [name, env] of cases) {
    it(`${name}: the run is stopped with the error and nothing is answered`, async () => {
      await start({ env });
      const secret = await pair();
      const { parent, callId } = await approvedResearch(secret);
      const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ wait: true }]) }));
      await web.done;
      expect(evs(web, "error")).toEqual([{ message: STOP }]);
      expect(evs(web, "message")).toHaveLength(0);
    });
  }

  it("exactly the three tools and one server runs and answers findings", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([]) }));
    await web.done;
    expect(evs(web, "error")).toHaveLength(0);
    expect(evs(web, "message")).toHaveLength(1);
  });

  it("an API-key start is still refused (the subscription check stays)", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: `${flow([])} APIKEYSOURCE` }));
    await web.done;
    expect(evs(web, "message")).toHaveLength(0);
    expect(evs(web, "error")).toHaveLength(1);
    expect(evs(web, "error")[0].message).not.toBe(STOP);
  });
});

describe("the web turn's stream", () => {
  for (const tool of ["mcp__gilb__read_record", "WebFetch", "Bash", "mcp__gilb__run_named_role"]) {
    it(`a tool_use of ${tool} stops the run with the error and nothing is answered`, async () => {
      await start({ env: webEnv });
      const secret = await pair();
      const { parent, callId } = await approvedResearch(secret);
      const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ tool_use: tool }, { wait: true }]) }));
      await web.done;
      expect(evs(web, "error")).toEqual([{ message: "The web search could not start safely, so it was stopped." }]);
      expect(evs(web, "message")).toHaveLength(0);
    });
  }

  it("a foreign tool_use writes exactly one bridge log line naming the tool, without the brief or any argument (B3, as the connector's logWebStopped)", async () => {
    const lines = [];
    await start({ env: webEnv, log: (l) => lines.push(String(l)) });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ search: { id: "s1", urls: ["https://www.example.org/a"] } }, { tool_use: "Bash" }, { wait: true }]) }));
    await web.done;
    const stopped = lines.filter((l) => l.includes("research run") && l.includes("stopped: tool"));
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toMatch(/^research run [0-9a-f]{16} stopped: tool Bash is not one of the three$/);
    for (const text of [GOOD.question, GOOD.purpose, "WEBFLOW"]) expect(stopped[0]).not.toContain(text);
  });

  it("the tool name in that line is one line of at most 80 characters", async () => {
    const lines = [];
    await start({ env: webEnv, log: (l) => lines.push(String(l)) });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const odd = `Ba\nsh${"x".repeat(200)}`;
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ tool_use: odd }, { wait: true }]) }));
    await web.done;
    const stopped = lines.filter((l) => l.includes("stopped: tool"));
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toMatch(/stopped: tool Bash?x* is not one of the three$/);
    expect(stopped[0]).not.toMatch(/[\r\n]/);
    expect(stopped[0].split(" stopped: tool ")[1].replace(" is not one of the three", "").length).toBeLessThanOrEqual(80);
  });

  it("the server lists only open_page and save_findings; any other tool is an MCP error and nothing is relayed", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const before = evs(parent, "tool_request").length;
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ list: true }, { call: { name: "read_record", arguments: {} } }, { call: { name: "bridge_approve", arguments: {} } }, { call: { name: "ask_agent_research", arguments: GOOD } }, { call: { name: "render_pdf", arguments: {} } }]) }));
    await web.done;
    expect(logRows("list")[0].names).toEqual(["open_page", "save_findings"]);
    const calls = logRows("call");
    expect(calls).toHaveLength(4);
    for (const c of calls) expect(c.reply.code).toBe(-32602);
    expect(evs(parent, "tool_request")).toHaveLength(before);
    expect(evs(parent, "approval_request")).toHaveLength(1); // only the research card of the parent
    expect(evs(web, "approval_request")).toHaveLength(0);
  });
});

describe("open_page and save_findings in the web turn", () => {
  const A = "https://www.example.org/a";
  const PAGE = "The tower was finished in 1889 and is 330 metres tall.";
  const QUOTE = "finished in 1889 and is 330 metres tall";
  async function pageServer(body) {
    const server = http.createServer((req, res) => {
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

  it("search, open_page of a listed address, save_findings: the answer is exactly the findings JSON and never the model's closing text", async () => {
    const server = await pageServer(PAGE);
    await start({ env: webEnv, researchDeps: fakeDeps(server) });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const save = { answered: "yes", findings: [{ claim: "The tower is 330 m tall.", address: A, quote: QUOTE, period: "1889" }] };
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ search: { id: "ws1", query: "tower height", urls: [A, "https://www.example.org/b"] } }, { call: { name: "open_page", arguments: { url: A } } }, { call: { name: "save_findings", arguments: save } }, { result: "MODEL OWN CLOSING TEXT" }]) }));
    await web.done;
    const calls = logRows("call");
    expect(calls[0].isError).toBe(false);
    expect(calls[0].reply.content[0].text).toBe(`${A}\nDate read: 2026-12-03\n\n${PAGE}`);
    expect(calls[1].isError).toBe(false);
    expect(calls[1].reply.content[0].text).toContain("1 finding kept.");
    const msgs = evs(web, "message");
    expect(msgs).toHaveLength(1);
    expect(msgs[0].content).toBe(JSON.stringify({
      role: "Agent.Research",
      answered: "yes",
      findings: [{ claim: "The tower is 330 m tall.", address: A, quote: QUOTE, period: "1889", dateRead: "2026-12-03" }],
      dropped: 0,
      opened: [A],
      note: FINDINGS_NOTE,
    }));
    expect(JSON.stringify(web.events)).not.toContain("MODEL OWN CLOSING TEXT");
    expect(evs(web, "error")).toHaveLength(0);
    const activity = evs(web, "activity");
    expect(activity.map((a) => a.tool)).toEqual(["WebSearch", "open_page", "save_findings"]);
    expect(activity[0].summary).toBe("tower height");
    expect(activity[1].summary).toBe(A);
    expect(activity[2].summary).toBe("1 finding");
  });

  it("a run that saved nothing answers answered no with no findings (the model's text is thrown away)", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ result: "I found it: 42" }]) }));
    await web.done;
    expect(JSON.parse(evs(web, "message")[0].content)).toEqual({ role: "Agent.Research", answered: "no", findings: [], dropped: 0, opened: [], note: FINDINGS_NOTE });
    expect(JSON.stringify(web.events)).not.toContain("I found it");
  });

  it("a model error still answers the findings it saved", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ search: { id: "ws1", urls: [] } }, { result: "MODEL FAILED TEXT" }, { isError: true }]) }));
    await web.done;
    expect(evs(web, "error")).toHaveLength(0);
    expect(evs(web, "message")).toHaveLength(1);
    expect(JSON.parse(evs(web, "message")[0].content).role).toBe("Agent.Research");
    expect(JSON.stringify(web.events)).not.toContain("MODEL FAILED TEXT");
  });

  it("open_page refuses an unlisted address, no list yet, and a listed loopback address", async () => {
    await start({ env: webEnv, researchDeps: { allowedWaitMs: 600 } });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([
      { call: { name: "open_page", arguments: { url: A } } }, // no search yet
      { search: { id: "ws1", urls: [A, "http://127.0.0.1/x"] } },
      { call: { name: "open_page", arguments: { url: "https://www.example.org/other" } } }, // not listed
      { call: { name: "open_page", arguments: { url: "http://127.0.0.1/x" } } }, // listed, loopback
      { call: { name: "open_page", arguments: { url: A, extra: 1 } } },
    ]) }));
    await web.done;
    const texts = logRows("call").map((c) => [c.isError, c.reply.content[0].text]);
    expect(texts).toEqual([
      [true, "No search result list could be read, so no page was opened. Search first."],
      [true, "Open only an address a search in this run returned. A link on a page is not one: search for it."],
      [true, "That address points at this computer or its network, so it was not opened."],
      [true, "open_page takes only url."],
    ]);
  });

  it("with the default wait, open_page before any search waits about 3 seconds, then refuses", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const t0 = Date.now();
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ call: { name: "open_page", arguments: { url: A } } }]) }));
    await web.done;
    const took = Date.now() - t0;
    expect(logRows("call")[0].reply.content[0].text).toBe("No search result list could be read, so no page was opened. Search first.");
    expect(took).toBeGreaterThan(2400);
    expect(took).toBeLessThan(4500);
  }, 15000);

  it("an open_page that waits is woken by a search result that arrives within the wait and then opens the page", async () => {
    const server = await pageServer(PAGE);
    await start({ env: webEnv, researchDeps: fakeDeps(server, { allowedWaitMs: 3000 }) });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const t0 = Date.now();
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ callAsync: { name: "open_page", arguments: { url: A } } }, { sleep: 300 }, { search: { id: "ws1", urls: [A] } }]) }));
    await web.done;
    const call = logRows("call")[0];
    expect(call.isError).toBe(false);
    expect(call.reply.content[0].text).toContain(PAGE);
    expect(Date.now() - t0).toBeLessThan(2500); // woken, not timed out
  }, 15000);

  it("every call counts against the shared tool budget", async () => {
    await start({ env: webEnv, maxToolCalls: 3 });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ search: { id: "ws1", urls: [A] } }, { call: { name: "open_page", arguments: { url: "http://127.0.0.1/x" } } }, { call: { name: "save_findings", arguments: { answered: "no", findings: [] } } }]) }));
    await web.done;
    const calls = logRows("call");
    expect(calls[1].reply.content[0].text).toBe("This turn has used all its tool rounds. Tell the person what you did, and stop.");
    expect(calls[1].isError).toBe(true);
    expect(evs(parent, "budget_spent")).toHaveLength(1);
  });

  it("nothing of the web turn is written to disk", async () => {
    const server = await pageServer(PAGE);
    await start({ env: webEnv, researchDeps: fakeDeps(server) });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const list = () => {
      const out = [];
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.name !== "claude.log") out.push(`${path.relative(dir, p)}:${fs.statSync(p).size}`);
        }
      };
      walk(dir);
      return out.sort();
    };
    const tmpBefore = fs.readdirSync(os.tmpdir()).filter((n) => /gilb|research|findings/i.test(n)).sort();
    const before = list();
    const save = { answered: "yes", findings: [{ claim: "c", address: A, quote: QUOTE, period: "1889" }] };
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ search: { id: "ws1", urls: [A] } }, { call: { name: "open_page", arguments: { url: A } } }, { call: { name: "save_findings", arguments: save } }]) }));
    await web.done;
    expect(evs(web, "message")).toHaveLength(1);
    expect(list()).toEqual(before);
    expect(fs.readdirSync(os.tmpdir()).filter((n) => /gilb|research|findings/i.test(n)).sort()).toEqual(tmpBefore);
  });
});

describe("the web turn's time limit", () => {
  it("a web turn that never ends is stopped at its limit and still answers the findings JSON", async () => {
    await start({ env: webEnv, webMaxMs: 500 });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ search: { id: "ws1", urls: [] } }, { wait: true }]) }));
    await web.done;
    expect(evs(web, "error")).toHaveLength(0);
    const msgs = evs(web, "message");
    expect(msgs).toHaveLength(1);
    expect(JSON.parse(msgs[0].content)).toEqual({ role: "Agent.Research", answered: "no", findings: [], dropped: 0, opened: [], note: FINDINGS_NOTE });
    // Off Windows the stand-in logs the SIGTERM it was sent. Windows has no SIGTERM to catch (the bridge ends the tree with taskkill /F), so there
    // the proof is the web run's stand-in process being gone (the same check bridge.test.mjs makes for WAITFOREVER).
    if (process.platform === "win32") {
      const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
      await until(() => webRuns().length === 1 && !alive(webRuns()[0].pid), "the child to be stopped", 10000);
    } else await until(() => logRows("sigterm").length === 1, "the child to be stopped");
  });
});

describe("hello and the switch", () => {
  const hello = async (secret) => (await fetch(`${base}/v1/hello`, { headers: secret ? { "x-bridge-secret": secret } : { origin: APP } })).json();
  it("paired: webHop 1; with noWeb or GILB_NO_WEB: absent; unpaired: absent", async () => {
    await start();
    const secret = await pair();
    expect((await hello(secret)).webHop).toBe(1);
    expect("webHop" in (await hello())).toBe(false);
    await bridge.close();
    await removeTestDir(dir);
    await start({ noWeb: true });
    const s2 = await pair();
    expect("webHop" in (await hello(s2))).toBe(false);
    expect((await hello(s2)).liveTurns).toBe(true); // the rest of the paired answer is unchanged
    await bridge.close();
    await removeTestDir(dir);
    await start({ env: { GILB_NO_WEB: "1" } });
    const s3 = await pair();
    expect("webHop" in (await hello(s3))).toBe(false);
  });

  it("--no-web is a command-line flag (research only)", () => {
    expect(parseCli(["--no-web"]).noWeb).toBe(true);
    expect(parseCli([]).noWeb).toBe(false);
  });
});

describe("the web turn's time-limit paragraph (B3, the connector's hopWebTimeLimitParagraph without its clock sentence)", () => {
  it("the web run's prompt ends with the bridge's own limit, in minutes of webMaxMs, after the page's task", async () => {
    await start({ env: webEnv, webMaxMs: 7 * 60 * 1000 });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ result: "done" }]) }));
    await web.done;
    const [run] = webRuns();
    expect(run.prompt.startsWith(`WEBFLOW:${JSON.stringify([{ result: "done" }])}\n\nTime limit. You have up to 7 minutes. `)).toBe(true);
    expect(run.prompt.endsWith("If you cannot finish in time, save the findings you have with save_findings and stop.")).toBe(true);
    expect(run.prompt).not.toContain("Hand-off clock");
    expect(run.prompt).not.toContain("record or table tag");
  });
  it("the default limit is the bridge's 15 minutes", async () => {
    await start({ env: webEnv });
    const secret = await pair();
    const { parent, callId } = await approvedResearch(secret);
    const web = await openTurn(secret, hopBody(parent, callId, { prompt: flow([{ result: "done" }]) }));
    await web.done;
    expect(webRuns()[0].prompt).toContain("\n\nTime limit. You have up to 15 minutes. ");
  });
  it("an ordinary hand-off's prompt is the task, unchanged", async () => {
    await start();
    const secret = await pair();
    const parent = await openParent(secret);
    void mcpCall(parent.mcpUrl, "run_named_role", { role: "R", task: "t" }, 62);
    await until(() => evs(parent, "tool_request").length > 0, "the role call");
    const id = evs(parent, "tool_request")[0].id;
    const plain = await openTurn(secret, { system: "You are Agent.X.", tools: [], prompt: "the plain task", parentTurnId: parent.turnId, parentCallId: id });
    await plain.done;
    expect(runs().find((r) => r.prompt.includes("the plain task")).prompt).toBe("the plain task");
  });
});
