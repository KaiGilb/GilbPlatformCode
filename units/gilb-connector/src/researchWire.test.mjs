// @vitest-environment node
// ResearchHandOff release A, batch 4a: the parent side. The real connector talks to a fake platform server.
// What is tested: when ask_agent_research is listed, the checks before it is sent, where webHop goes, and the contract of the hop that comes back.
// Every test has its own temp root. No web search is started here: the nested run is batch 4b.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as connector from "../connector/gilb-connector.mjs";

const { researchOffered, parseCli, RESEARCH_TOOL_NAME, BRIEF_FULL_TEXT } = connector;

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const CONNECTOR = fileURLToPath(new URL("../connector/gilb-connector.mjs", import.meta.url));
const HOP = "0123456789abcdef01234567";
const RESEARCH = { v: 1, tool: { name: "ask_agent_research", description: "Ask for outside sources.", inputSchema: { type: "object" } } };
const PLATFORM_TOOLS = [
  { name: "read_record", description: "Read.", inputSchema: { type: "object" } },
  { name: "run_named_role", description: "Role.", inputSchema: { type: "object" } },
];
const BRIEF = { question: "What do public sources say about tower heights?", purpose: "To compare with our plan." };
const NOT_OFFERED = { error: "ask_agent_research is not offered here.", next: "Go on without the web, and tell the person that outside sources were not looked up." };
const CONTRACT = "The research hand-off did not match its contract, so no web search was started.";
const NOT_BUILT = "The research run is not built in this version yet.";

let base;
let home;
let claudeLog;
const closers = [];
const boxes = [];
const procs = [];

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "gilb-research-wire-"));
  home = join(base, "home");
  mkdirSync(home);
  claudeLog = join(base, "claude.log");
  closers.push(() => rmSync(base, { recursive: true, force: true }));
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const proc of procs.splice(0)) proc.kill("SIGKILL");
  for (const box of boxes.splice(0)) {
    box.session.close();
    await Promise.race([box.session.done, new Promise((r) => setTimeout(r, 4000))]);
  }
  for (const close of closers.splice(0).reverse()) await close();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(25);
  return check();
};

/** A fake platform. `ctx` is merged into the /context answer. `tool(body)` may answer a /tool call; undefined gives a plain result. */
function door({ ctx = {}, system = "You are Agent.Test.", tool } = {}) {
  const posts = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const path = req.url.replace(/^.*\/claude-code\//, "");
    posts.push({ path, body });
    let answer;
    if (path === "context") answer = { system, tools: PLATFORM_TOOLS, ...ctx };
    else if (body.name === "hop_done") answer = { result: JSON.stringify({ closed: true }) };
    else answer = (tool && tool(body)) ?? { result: JSON.stringify({ ok: true }) };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(answer));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      closers.push(() => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }));
      resolve({ origin: `http://127.0.0.1:${server.address().port}`, posts });
    });
  });
}

const env = (extra = {}) => ({ PATH: process.env.PATH, HOME: home, GILB_HOME: home, TMPDIR: base, TEMP: base, TMP: base, GILB_CONNECTOR_COMPUTER_MODULE: FAKE_COMPUTER, FAKE_CLAUDE_LOG: claudeLog, ...extra });

function connect(origin, opts = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  output.setEncoding("utf8");
  let out = "";
  output.on("data", (d) => (out += d));
  const { env: extraEnv, ...rest } = opts;
  const session = connector.startConnector({ input, output, origin, as: "me", turnId: "turn-research-01", claudeBin: FAKE_CLAUDE, env: env(extraEnv), ...rest });
  let next = 1;
  const box = {
    session,
    send: (msg) => input.write(JSON.stringify(msg) + "\n"),
    answer: (id) => out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === id),
    async rpc(method, params = {}) {
      const id = next++;
      box.send({ jsonrpc: "2.0", id, method, params });
      expect(await until(() => box.answer(id))).toBeTruthy();
      return box.answer(id).result;
    },
    async names() {
      return (await box.rpc("tools/list")).tools.map((t) => t.name);
    },
    async call(name, args) {
      const result = await box.rpc("tools/call", { name, arguments: args });
      const text = result.content[0].text;
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      return { isError: result.isError === true, text, json };
    },
  };
  boxes.push(box);
  return box;
}

const toolPosts = (d, name) => d.posts.filter((p) => p.path === "tool" && p.body.name === name);
const researchHop = (extra = {}) => ({
  hop: { id: HOP, via: "ask_agent_research", role: "Agent.Research", task: "Find sources.", system: "You are Agent.Research.", tools: [], answer: { role: "Agent.Research" }, web: { v: 1 }, ...extra },
});

describe("Off: the tool is listed only when everything agrees", () => {
  it("no research field: not listed, every other tool still listed, a read still works (Compat)", async () => {
    const d = await door();
    const box = connect(d.origin);
    const names = await box.names();
    expect(names).not.toContain(RESEARCH_TOOL_NAME);
    expect(names).toContain("read_record");
    expect(names).toContain("run_named_role");
    expect(names).toContain("gilbplatform_task");
    const read = await box.call("read_record", { id: "x" });
    expect(read.isError).toBe(false);
    expect(read.json).toEqual({ ok: true });
  });
  it("research v 2: not listed", async () => {
    const d = await door({ ctx: { research: { ...RESEARCH, v: 2 } } });
    expect(await connect(d.origin).names()).not.toContain(RESEARCH_TOOL_NAME);
  });
  it("research with v as the text '1': not listed", async () => {
    const d = await door({ ctx: { research: { ...RESEARCH, v: "1" } } });
    expect(await connect(d.origin).names()).not.toContain(RESEARCH_TOOL_NAME);
  });
  it("research with another tool name: not listed", async () => {
    const d = await door({ ctx: { research: { v: 1, tool: { ...RESEARCH.tool, name: "ask_agent_other" } } } });
    expect(await connect(d.origin).names()).not.toContain("ask_agent_other");
  });
  it("research that is not an object: not listed", async () => {
    for (const research of ["yes", 1, [RESEARCH], null]) {
      const d = await door({ ctx: { research } });
      expect(await connect(d.origin).names()).not.toContain(RESEARCH_TOOL_NAME);
    }
  });
  it("GILB_NO_WEB=1 in the env: not listed", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    expect(await connect(d.origin, { env: { GILB_NO_WEB: "1" } }).names()).not.toContain(RESEARCH_TOOL_NAME);
  });
  it("the noWeb option: not listed", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    expect(await connect(d.origin, { noWeb: true }).names()).not.toContain(RESEARCH_TOOL_NAME);
  });
  it("the --no-web flag of the real process: not listed", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    const run = async (flags) => {
      const proc = spawn(process.execPath, [CONNECTOR, "--as", "me", "--origin", d.origin, "--claude", FAKE_CLAUDE, ...flags], { env: env(), stdio: ["pipe", "pipe", "pipe"] });
      procs.push(proc);
      let out = "";
      proc.stdout.on("data", (c) => (out += c));
      proc.stdin.on("error", () => undefined);
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list", params: {} }) + "\n");
      expect(await until(() => out.includes('"id":7'))).toBe(true);
      return JSON.parse(out.split("\n").filter(Boolean).find((l) => l.includes('"id":7'))).result.tools.map((t) => t.name);
    };
    expect(await run([])).toContain(RESEARCH_TOOL_NAME);
    expect(await run(["--no-web"])).not.toContain(RESEARCH_TOOL_NAME);
  }, 30000);
  it("parseCli: --no-web and GILB_NO_WEB set noWeb; the help text names the flag", () => {
    expect(parseCli(["--as", "me"], {}).noWeb).toBe(false);
    expect(parseCli(["--as", "me", "--no-web"], {}).noWeb).toBe(true);
    expect(parseCli(["--as", "me"], { GILB_NO_WEB: "1" }).noWeb).toBe(true);
    expect(parseCli(["--as", "me"], { GILB_NO_WEB: "0" }).noWeb).toBe(false);
    expect(parseCli(["--help"], {}).noWeb).toBe(false);
  });
  it("the Codex runner: not listed", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    expect(await connect(d.origin, { hopCli: "codex" }).names()).not.toContain(RESEARCH_TOOL_NAME);
  });
  it("good case: v 1 lists it once, after the platform tools and before the local ones", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    const names = await connect(d.origin).names();
    expect(names.filter((n) => n === RESEARCH_TOOL_NAME)).toHaveLength(1);
    expect(names.indexOf(RESEARCH_TOOL_NAME)).toBe(names.indexOf("run_named_role") + 1);
    expect(names.indexOf(RESEARCH_TOOL_NAME)).toBeLessThan(names.indexOf("gilbplatform_task"));
  });
});

describe("researchOffered", () => {
  const ok = { research: RESEARCH, hopMode: false, hopCli: "claude", noWeb: false };
  it("is true when everything agrees", () => expect(researchOffered(ok)).toBe(true));
  it("is false for each reason alone", () => {
    expect(researchOffered({ ...ok, research: undefined })).toBe(false);
    expect(researchOffered({ ...ok, research: { ...RESEARCH, v: 2 } })).toBe(false);
    expect(researchOffered({ ...ok, research: { v: 1, tool: { name: "other" } } })).toBe(false);
    expect(researchOffered({ ...ok, research: { v: 1 } })).toBe(false);
    expect(researchOffered({ ...ok, hopMode: true })).toBe(false);
    expect(researchOffered({ ...ok, hopCli: "codex" })).toBe(false);
    expect(researchOffered({ ...ok, noWeb: true })).toBe(false);
  });
});

describe("NotOffered", () => {
  it("a call when not offered gets the error, and nothing is sent", async () => {
    const d = await door();
    const box = connect(d.origin);
    const r = await box.call(RESEARCH_TOOL_NAME, BRIEF);
    expect(r.isError).toBe(true);
    expect(r.json).toEqual(NOT_OFFERED);
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  });
  it("a call with the Codex runner is refused the same way", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    const r = await connect(d.origin, { hopCli: "codex" }).call(RESEARCH_TOOL_NAME, BRIEF);
    expect(r.json).toEqual(NOT_OFFERED);
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  });
  it("a call with GILB_NO_WEB=1 is refused the same way", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    const r = await connect(d.origin, { env: { GILB_NO_WEB: "1" } }).call(RESEARCH_TOOL_NAME, BRIEF);
    expect(r.json).toEqual(NOT_OFFERED);
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  });
});

describe("Brief", () => {
  const SIX = "alpha granite harbour lantern meadow nectar";
  const SENT = { question: `Is it true that ${SIX} is typical?`, purpose: "To judge it." };
  const withRead = (text) => ({ ctx: { research: RESEARCH }, tool: (b) => (b.name === "read_record" ? { result: text } : undefined) });
  it("an extra field: error, nothing sent", async () => {
    const d = await door({ ctx: { research: RESEARCH } });
    const r = await connect(d.origin).call(RESEARCH_TOOL_NAME, { ...BRIEF, vault: "x" });
    expect(r.isError).toBe(true);
    expect(r.json).toEqual({ error: "The brief has only question, purpose, mustHave and mustAvoid.", next: "Write the brief again and call ask_agent_research again." });
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  });
  it("six words copied from an earlier read_record answer: refused 'copied', nothing sent", async () => {
    const d = await door(withRead(`Note body. Then ${SIX} appears in the record.`));
    const box = connect(d.origin);
    await box.call("read_record", { id: "x" });
    const r = await box.call(RESEARCH_TOOL_NAME, SENT);
    expect(r.isError).toBe(true);
    expect(r.json.rule).toBe("copied");
    expect(r.json.error).toContain(SIX);
    expect(r.json.next).toBe("Write the brief again in your own general words and call ask_agent_research again.");
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  });
  it("a number of four digits from an earlier answer: refused 'number', nothing sent", async () => {
    const d = await door(withRead("The budget is 48213 in total."));
    const box = connect(d.origin);
    await box.call("read_record", { id: "x" });
    const r = await box.call(RESEARCH_TOOL_NAME, { question: "Is a budget of 48213 usual?", purpose: "To judge it." });
    expect(r.json.rule).toBe("number");
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  });
  it("six words from the /context system text: refused, nothing sent", async () => {
    const d = await door({ ctx: { research: RESEARCH }, system: `You are Agent.Test. Rules: ${SIX} and more.` });
    const box = connect(d.origin);
    await box.names();
    const r = await box.call(RESEARCH_TOOL_NAME, SENT);
    expect(r.json.rule).toBe("copied");
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  });
  it("six words from the content of an earlier hand-off answer: refused, nothing sent", async () => {
    // The parent never reads the record itself: only the child does, and the parent sees the hand-off's content.
    const d = await door({
      ctx: { research: RESEARCH },
      tool: (b) => {
        if (b.name === "run_named_role") return { hop: { id: HOP, system: "You are Agent.Test.", task: "go", tools: [PLATFORM_TOOLS[0]], role: "Agent.Test", answer: { role: "Agent.Test" } } };
        if (b.name === "read_record" && b.hop) return { result: `Found: ${SIX} in the record.` };
        return undefined;
      },
    });
    const box = connect(d.origin);
    const hop = await box.call("run_named_role", { role: "Agent.Test", task: "a" });
    expect(hop.text).toContain(SIX);
    expect(toolPosts(d, "read_record").every((p) => p.body.hop)).toBe(true);
    const r = await box.call(RESEARCH_TOOL_NAME, SENT);
    expect(r.json.rule).toBe("copied");
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(0);
  }, 30000);
  it("an ordinary brief is sent once, with webHop 1 and the trimmed brief as arguments", async () => {
    const d = await door({ ctx: { research: RESEARCH }, tool: (b) => (b.name === RESEARCH_TOOL_NAME ? { result: JSON.stringify({ rounds: "limit" }) } : undefined) });
    const box = connect(d.origin);
    await box.call(RESEARCH_TOOL_NAME, { question: `  ${BRIEF.question}  `, purpose: ` ${BRIEF.purpose} `, mustHave: [" a source "] });
    const sent = toolPosts(d, RESEARCH_TOOL_NAME);
    expect(sent).toHaveLength(1);
    expect(sent[0].body.webHop).toBe(1);
    expect(JSON.parse(sent[0].body.arguments)).toEqual({ ...BRIEF, mustHave: ["a source"] });
  });
});

describe("WebHopOnlyHere", () => {
  it("over a whole session, webHop is on the ask_agent_research body only, with value 1", async () => {
    const d = await door({
      ctx: { research: RESEARCH },
      tool: (b) => {
        if (b.name === "run_named_role") return { hop: { id: HOP, system: "You are Agent.Test.", task: "go", tools: [PLATFORM_TOOLS[0]], role: "Agent.Test", answer: { role: "Agent.Test" } } };
        if (b.name === RESEARCH_TOOL_NAME) return { result: JSON.stringify({ ok: "later" }) };
        return undefined;
      },
    });
    const box = connect(d.origin);
    await box.names();
    await box.call("read_record", { id: "x" });
    await box.call("run_named_role", { role: "Agent.Test", task: "a" });
    await box.call(RESEARCH_TOOL_NAME, BRIEF);
    const withFlag = d.posts.filter((p) => "webHop" in p.body);
    expect(d.posts.length).toBeGreaterThanOrEqual(6);
    expect(withFlag).toHaveLength(1);
    expect(withFlag[0].body.name).toBe(RESEARCH_TOOL_NAME);
    expect(withFlag[0].body.webHop).toBe(1);
    expect(d.posts.filter((p) => p.path === "context").every((p) => !("webHop" in p.body))).toBe(true);
  }, 30000);
  it("when research is not offered, no body has webHop", async () => {
    const d = await door();
    const box = connect(d.origin);
    await box.names();
    await box.call("read_record", { id: "x" });
    await box.call(RESEARCH_TOOL_NAME, BRIEF);
    expect(d.posts.some((p) => "webHop" in p.body)).toBe(false);
  });
});

describe("Mark: the hop that comes back is checked before anything runs", () => {
  const research = (hopExtra) => door({ ctx: { research: RESEARCH }, tool: (b) => (b.name === RESEARCH_TOOL_NAME ? researchHop(hopExtra) : undefined) });
  const closed = (d) => d.posts.filter((p) => p.body.name === "hop_done" && p.body.hop?.id === HOP);

  async function failsWith(d, reason, name = RESEARCH_TOOL_NAME, args = BRIEF) {
    const box = connect(d.origin);
    const r = await box.call(name, args);
    expect(r.isError).toBe(true);
    expect(r.json.reason).toBe(reason);
    expect(await until(() => closed(d).length === 1)).toBe(true);
    expect(existsSync(claudeLog)).toBe(false);
  }

  it("a vault tool in tools: failed, hop closed, no child", async () => failsWith(await research({ tools: [{ name: "read_record" }] }), CONTRACT));
  it("web v 2: same", async () => failsWith(await research({ web: { v: 2 } }), CONTRACT));
  it("web with another key: same", async () => failsWith(await research({ web: { v: 1, x: 1 } }), CONTRACT));
  it("web missing: same", async () => {
    const d = await door({ ctx: { research: RESEARCH }, tool: (b) => { if (b.name !== RESEARCH_TOOL_NAME) return undefined; const h = researchHop(); delete h.hop.web; return h; } });
    await failsWith(d, CONTRACT);
  });
  it("web that is not an object: same", async () => failsWith(await research({ web: 1 }), CONTRACT));
  it("via run_named_role: same", async () => failsWith(await research({ via: "run_named_role" }), CONTRACT));
  it("via missing: same", async () => {
    const d = await door({ ctx: { research: RESEARCH }, tool: (b) => { if (b.name !== RESEARCH_TOOL_NAME) return undefined; const h = researchHop(); delete h.hop.via; return h; } });
    await failsWith(d, CONTRACT);
  });
  it("a run_named_role call whose hop carries web: same", async () => {
    const d = await door({ ctx: { research: RESEARCH }, tool: (b) => (b.name === "run_named_role" ? researchHop({ via: "run_named_role", role: "Agent.Test", answer: { role: "Agent.Test" } }) : undefined) });
    await failsWith(d, CONTRACT, "run_named_role", { role: "Agent.Test", task: "a" });
  });
  it("a good research hop: the not-built failure, hop closed, no child", async () => failsWith(await research({}), NOT_BUILT));
  it("a research hop that is a good one for the contract is not mistaken for another: 'tools' empty array is required", async () => failsWith(await research({ tools: [] }), NOT_BUILT));
});

describe("NoResend", () => {
  it("the rounds-limit answer is not sent a second time, and the answer says so", async () => {
    const limit = { error: "this turn has used all its tool rounds", next: "tell the person what you did, and stop" };
    const d = await door({ ctx: { research: RESEARCH }, tool: (b) => (b.name === RESEARCH_TOOL_NAME ? { result: JSON.stringify(limit) } : undefined) });
    const box = connect(d.origin);
    const r = await box.call(RESEARCH_TOOL_NAME, BRIEF);
    expect(toolPosts(d, RESEARCH_TOOL_NAME)).toHaveLength(1);
    expect(r.isError).toBe(true);
    expect(r.json.next).toContain("a research hand-off is never sent again by the connector");
  });
});
