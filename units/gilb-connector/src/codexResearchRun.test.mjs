// @vitest-environment node
// Release C, batch C2: the Codex research run. The reader of a run's stream, the guard check in the nested web server,
// and whole runs of the real connector with a fake `codex` that really runs the hook command it is given.
//
// Item types in the real Codex 0.174.0 streams (trial R0 to R10): item.* of type error (the "--dangerously-bypass-hook-trust is enabled"
// notice, twice, right after thread.started), agent_message, web_search, mcp_tool_call and file_change (only R0, which is not a research run).
// Other events: thread.started, turn.started, turn.completed. No `reasoning`, `command_execution`, `collab_tool_call` or `todo_list`
// item was seen; the reader accepts `reasoning` as harmless and stops on the rest.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as connector from "../connector/gilb-connector.mjs";

const { RESEARCH_TOOL_NAME, FINDINGS_NOTE, startWebHop, codexWebReader, readHookLog, parseCli } = connector;

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CODEX = join(HERE, "fake-codex.mjs");
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const CONNECTOR = fileURLToPath(new URL("../connector/gilb-connector.mjs", import.meta.url));
const HOP = "0123456789abcdef01234567";
const TURN = "turn-codex-research-c2";
const RESEARCH = { v: 1, tool: { name: "ask_agent_research", description: "Ask for outside sources.", inputSchema: { type: "object" } } };
const BRIEF = { question: "What do public sources say about tower heights?", purpose: "To compare with our plan." };
const BYPASS = "`--dangerously-bypass-hook-trust` is enabled. Enabled hooks may run without review for this invocation.";
const STOPPED = "The research run on Codex was stopped: ";

let base;
const closers = [];
const procs = [];
const hops = [];
const boxes = [];

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "gilb-codex-research-"));
  closers.push(() => rmSync(base, { recursive: true, force: true }));
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const proc of procs.splice(0)) proc.kill("SIGKILL");
  for (const hop of hops.splice(0)) hop.close();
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
const rows = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

// ---------------------------------------------------------------- the reader

const rec = (name, id = "exec-1", allow = true) => JSON.stringify({ v: 1, id, name, allow, keys: [] }) + "\n";
const MCP_OPEN = "mcp__GilbPlatform__open_page";
const MCP_SAVE = "mcp__GilbPlatform__save_findings";

/** A web_search item as Codex prints it: the key "id" twice, the exec id last (JSON.parse keeps the last). */
function searchItem(execId, { urls = [], action = { type: "search", query: "q" }, done = true } = {}) {
  const results = urls.map((url) => ({ type: "text_result", url, title: "t", domain: "d", snippet: "s", ref_id: "r" }));
  const text = `{"id":"item_3","type":"web_search","id":${JSON.stringify(execId)},"query":"q","action":${JSON.stringify(action)}${done ? `,"results":${JSON.stringify(results)}` : ""}}`;
  return { type: done ? "item.completed" : "item.started", item: JSON.parse(text) };
}
const mcpItem = (tool, id = "item_4", { server = "GilbPlatform", type = "item.started" } = {}) => ({
  type,
  item: { id, type: "mcp_tool_call", server, tool, arguments: { url: "https://a.example/" }, result: null, error: null, status: "in_progress" },
});
const other = (type, extra = {}) => ({ type: "item.completed", item: { id: "item_9", type, ...extra } });

function reader({ log = rec("webrun"), addresses = "" } = {}) {
  const dir = mkdtempSync(join(base, "rd-"));
  const addressesFile = join(dir, "search-addresses");
  const hookLog = join(dir, "hook.jsonl");
  writeFileSync(addressesFile, addresses);
  if (log !== null) writeFileSync(hookLog, log);
  const r = codexWebReader(addressesFile, hookLog, HOP);
  const progress = { toolCalls: [] };
  const state = { killed: 0 };
  const kill = () => (state.killed += 1);
  return {
    r,
    progress,
    state,
    hookLog,
    feed: (...events) => events.forEach((e) => r.onEvent(e, progress, kill)),
    list: () => readFileSync(addressesFile, "utf8"),
    standard() {
      this.feed({ type: "thread.started", thread_id: "t" }, { type: "turn.started" });
    },
    finish() {
      this.feed({ type: "turn.completed", usage: {} });
      return r.outcome("");
    },
  };
}
const stoppedWith = (outcome, reason) => {
  expect(outcome).toEqual({ error: `${STOPPED}${reason}.` });
};

describe("readHookLog", () => {
  it("parsed lines; an empty file is an empty list", () => {
    const x = reader({ log: rec("webrun", "a") + rec(MCP_OPEN, "b", false) });
    expect(readHookLog(x.hookLog)).toEqual([
      { v: 1, id: "a", name: "webrun", allow: true, keys: [] },
      { v: 1, id: "b", name: MCP_OPEN, allow: false, keys: [] },
    ]);
    writeFileSync(x.hookLog, "");
    expect(readHookLog(x.hookLog)).toEqual([]);
  });
  it("a missing file, a line that is not JSON, a line of the wrong shape: null", () => {
    const x = reader({ log: "" });
    expect(readHookLog(join(base, "nope"))).toBe(null);
    writeFileSync(x.hookLog, rec("webrun") + "garbage\n" + rec("webrun"));
    expect(readHookLog(x.hookLog)).toBe(null);
    writeFileSync(x.hookLog, '{"v":2,"id":"a","name":"webrun","allow":true}\n');
    expect(readHookLog(x.hookLog)).toBe(null);
    writeFileSync(x.hookLog, '{"v":1,"id":"a","name":"webrun","allow":"yes"}\n');
    expect(readHookLog(x.hookLog)).toBe(null);
  });
  it("a last line still being written (no line break, not JSON) is not a failure", () => {
    const x = reader({ log: rec("webrun", "a") + '{"v":1,"id":"b"' });
    expect(readHookLog(x.hookLog)).toHaveLength(1);
  });
});

describe("codexWebReader: web search", () => {
  it("an allowed search adds its http and https result addresses, one per line, and the run ends with an empty text", () => {
    const x = reader();
    x.standard();
    x.feed(searchItem("exec-1", { urls: ["https://a.example/1", "ftp://b.example/", "not a url", "http://c.example/2", "https://d.example/x\ny", 7] }));
    expect(x.list()).toBe("https://a.example/1\nhttp://c.example/2\n");
    expect(x.state.killed).toBe(0);
    expect(x.finish()).toEqual({ text: "" });
  });
  it("the item.started of an allowed search is fine and adds nothing", () => {
    const x = reader();
    x.feed(searchItem("exec-1", { done: false, action: { type: "other" } }));
    expect(x.list()).toBe("");
    expect(x.state.killed).toBe(0);
  });
  it("a search whose id is not in the hook log is stopped and adds nothing", () => {
    const x = reader({ log: rec("webrun", "exec-OTHER") });
    x.feed(searchItem("exec-1", { urls: ["https://a.example/1"] }));
    expect(x.state.killed).toBe(1);
    expect(x.list()).toBe("");
    stoppedWith(x.finish(), "a web call the guard did not allow");
  });
  it("the id is the LAST id key of the item, not item_3", () => {
    const x = reader({ log: rec("webrun", "item_3") });
    x.feed(searchItem("exec-1", { urls: ["https://a.example/1"] }));
    expect(x.state.killed).toBe(1);
  });
  it("a search whose hook record is a deny, or of another tool name, is stopped", () => {
    for (const log of [rec("webrun", "exec-1", false), rec(MCP_OPEN, "exec-1")]) {
      const x = reader({ log });
      x.feed(searchItem("exec-1", { urls: ["https://a.example/1"] }));
      expect(x.state.killed).toBe(1);
      expect(x.list()).toBe("");
    }
  });
  it("a web_search item with no string id is stopped", () => {
    const x = reader();
    x.feed({ type: "item.completed", item: { id: 5, type: "web_search", action: { type: "search" }, results: [] } });
    expect(x.state.killed).toBe(1);
  });
  for (const action of [{ type: "other" }, { type: "open_page", url: "https://a.example/" }, { type: "find_in_page", pattern: "x" }, {}, undefined]) {
    it(`a completed search with action ${JSON.stringify(action)} is stopped`, () => {
      const x = reader();
      x.feed({ type: "item.completed", item: JSON.parse(`{"id":"item_3","type":"web_search","id":"exec-1","query":"q"${action ? `,"action":${JSON.stringify(action)}` : ""},"results":[{"url":"https://a.example/1"}]}`) });
      expect(x.state.killed).toBe(1);
      expect(x.list()).toBe("");
      stoppedWith(x.finish(), "a web call the guard did not allow");
    });
  }
  it("progress: a completed search is one tool call line", () => {
    const x = reader();
    x.feed(searchItem("exec-1", { done: false, action: { type: "other" } }), searchItem("exec-1"));
    expect(x.progress.toolCalls).toEqual(["web_search"]);
  });
});

describe("codexWebReader: the tools of the platform", () => {
  it("open_page and save_findings, one each with one hook record each: fine; started and completed count once", () => {
    const x = reader({ log: rec(MCP_OPEN, "e1") + rec(MCP_SAVE, "e2") });
    x.feed(mcpItem("open_page", "item_4"), mcpItem("open_page", "item_4", { type: "item.completed" }), mcpItem("save_findings", "item_5"), mcpItem("save_findings", "item_5", { type: "item.completed" }));
    expect(x.state.killed).toBe(0);
    expect(x.progress.toolCalls).toEqual(["open_page", "save_findings"]);
    expect(x.finish()).toEqual({ text: "" });
  });
  it("a second open_page with one hook record is stopped", () => {
    const x = reader({ log: rec(MCP_OPEN, "e1") });
    x.feed(mcpItem("open_page", "item_4"), mcpItem("open_page", "item_5"));
    expect(x.state.killed).toBe(1);
    stoppedWith(x.finish(), "a tool call the guard did not allow");
  });
  it("a deny record is not an allow record", () => {
    const x = reader({ log: rec(MCP_OPEN, "e1", false) });
    x.feed(mcpItem("open_page", "item_4"));
    expect(x.state.killed).toBe(1);
  });
  it("the records of one tool do not pay for the other", () => {
    const x = reader({ log: rec(MCP_OPEN, "e1") });
    x.feed(mcpItem("save_findings", "item_4"));
    expect(x.state.killed).toBe(1);
  });
  it("another server, or another tool of the right server: stopped", () => {
    const a = reader({ log: rec(MCP_OPEN) });
    a.feed(mcpItem("open_page", "item_4", { server: "Other" }));
    expect(a.state.killed).toBe(1);
    const b = reader({ log: rec("mcp__GilbPlatform__read_record") });
    b.feed(mcpItem("read_record", "item_4"));
    expect(b.state.killed).toBe(1);
  });
  it("progress lines carry no arguments", () => {
    const x = reader({ log: rec(MCP_OPEN) });
    x.feed(mcpItem("open_page", "item_4"));
    expect(x.progress.toolCalls.join("")).not.toContain("a.example");
  });
});

describe("codexWebReader: items and events that are not part of a run", () => {
  for (const type of ["file_change", "command_execution", "collab_tool_call", "todo_list", "something_new"]) {
    it(`an item of type ${type} is stopped`, () => {
      const x = reader();
      x.feed(other(type));
      expect(x.state.killed).toBe(1);
      stoppedWith(x.finish(), "an item that is not part of a research run");
    });
  }
  it("a file_change item that starts and then fails is stopped at its start", () => {
    const x = reader();
    x.feed({ type: "item.started", item: { id: "item_7", type: "file_change", changes: [], status: "in_progress" } });
    expect(x.state.killed).toBe(1);
  });
  it("agent_message and reasoning are harmless; the last message is the progress text", () => {
    const x = reader();
    x.feed(other("reasoning", { text: "think" }), other("agent_message", { text: "first" }), other("agent_message", { text: "second" }));
    expect(x.state.killed).toBe(0);
    expect(x.progress.lastText).toBe("second");
  });
  it("the bypass notice, as an item or as an error event, is accepted", () => {
    const x = reader();
    x.feed(other("error", { message: BYPASS }), { type: "error", message: BYPASS });
    expect(x.state.killed).toBe(0);
    expect(x.finish()).toEqual({ text: "" });
  });
  for (const message of ["Reconnecting... 1/5", "", `${BYPASS} extra`, undefined]) {
    it(`any other error item (${JSON.stringify(message)}) is stopped`, () => {
      const x = reader();
      x.feed(other("error", message === undefined ? {} : { message }));
      expect(x.state.killed).toBe(1);
      stoppedWith(x.finish(), "an unexpected error from Codex");
    });
    it(`any other error event (${JSON.stringify(message)}) is stopped`, () => {
      const x = reader();
      x.feed({ type: "error", ...(message === undefined ? {} : { message }) });
      expect(x.state.killed).toBe(1);
    });
  }
  it("turn.failed is an error outcome", () => {
    const x = reader();
    x.feed({ type: "turn.failed", error: { message: "boom" } });
    expect(x.r.outcome("")).toEqual({ error: "Codex: boom" });
  });
  it("no turn.completed: an error outcome", () => {
    const x = reader();
    x.standard();
    expect(x.r.outcome("")).toEqual({ error: "Codex stopped without an answer." });
  });
  it("after a stop nothing more is read: no second kill, no addresses", () => {
    const x = reader();
    x.feed(other("file_change"), searchItem("exec-1", { urls: ["https://a.example/1"] }));
    expect(x.state.killed).toBe(1);
    expect(x.list()).toBe("");
  });
  it("an event that is not an object adds nothing", () => {
    const x = reader();
    x.feed(null, 5, "x", [], { type: 3 });
    expect(x.state.killed).toBe(0);
  });
  it("the stop is one stderr line with the hop id and the reason, and nothing of the item", () => {
    const spy = vi.spyOn(process.stderr, "write");
    const x = reader();
    x.feed(other("command_execution", { command: "cat /etc/secret-thing" }));
    const lines = spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("research run"));
    expect(lines).toEqual([`gilb-connector: research run ${HOP} stopped: an item that is not part of a research run\n`]);
  });
});

describe("codexWebReader: the guard's own log", () => {
  it("a tool item and an empty hook log: the guard did not run", () => {
    const x = reader({ log: "" });
    x.feed(searchItem("exec-1"));
    expect(x.state.killed).toBe(1);
    stoppedWith(x.finish(), "the guard did not run");
  });
  it("a tool item and a missing hook log: the guard did not run or could not be read, an error", () => {
    const x = reader({ log: null });
    x.feed(mcpItem("open_page"));
    expect(x.state.killed).toBe(1);
    expect(x.finish()).toHaveProperty("error");
  });
  it("an unparsable hook log: stopped", () => {
    const x = reader({ log: "not json\n" });
    x.feed(mcpItem("open_page"));
    expect(x.state.killed).toBe(1);
    stoppedWith(x.finish(), "the guard log could not be read");
  });
  it("the log is read fresh at each tool item: a record that arrives later counts", () => {
    const x = reader({ log: rec(MCP_OPEN, "e1") });
    x.feed(mcpItem("open_page", "item_4"));
    appendFileSync(x.hookLog, rec(MCP_OPEN, "e2"));
    x.feed(mcpItem("open_page", "item_5"));
    expect(x.state.killed).toBe(0);
  });
  it("an allow record whose name is none of the three is an error at the end, even with no tool item", () => {
    const x = reader({ log: rec("shell", "e1") });
    x.standard();
    stoppedWith(x.finish(), "the guard log holds a tool that is not allowed");
  });
  it("a deny record of another name is only a record of a refusal: fine", () => {
    const x = reader({ log: rec("shell", "e1", false) });
    x.standard();
    expect(x.finish()).toEqual({ text: "" });
  });
  it("an unreadable hook log at the end is an error even when no tool item came", () => {
    const x = reader({ log: "oops\n" });
    x.standard();
    stoppedWith(x.finish(), "the guard log could not be read");
  });
  it("tool items seen and the log emptied afterwards: the guard did not run", () => {
    const x = reader({ log: rec("webrun") });
    x.feed(searchItem("exec-1"));
    writeFileSync(x.hookLog, "");
    stoppedWith(x.finish(), "the guard did not run");
  });
});

// ---------------------------------------------------------------- the nested web server checks the guard too

function webSession({ hookLog, withLog = true } = {}) {
  const dir = mkdtempSync(join(base, "wh-"));
  const findingsPath = join(dir, "findings.json");
  const addressesPath = join(dir, "search-addresses");
  const hookLogPath = hookLog ?? join(dir, "hook.jsonl");
  writeFileSync(addressesPath, "https://pages.example/a\n");
  if (withLog) writeFileSync(hookLogPath, "");
  const calls = [];
  const transport = (req) => {
    calls.push(req);
    return Promise.reject(new Error("no page in this test"));
  };
  const input = new PassThrough();
  const output = new PassThrough();
  output.setEncoding("utf8");
  let out = "";
  output.on("data", (c) => (out += c));
  const hop = startWebHop({
    input,
    output,
    findingsPath,
    addressesPath,
    ...(hookLog === null ? {} : { hookLogPath }),
    pageDeps: { allowedWaitMs: 300, transport, lookupAll: async () => [{ address: "93.184.216.34", family: 4 }] },
  });
  hops.push(hop);
  let next = 1;
  const answerOf = (id) => out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === id);
  return {
    hookLog: hookLogPath,
    calls,
    findingsPath,
    answerOf,
    rawCall(id, name, args, meta) {
      input.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args, _meta: meta } }) + "\n");
    },
    async call(name, args, callId) {
      const id = next++;
      const meta = callId === undefined ? {} : { _meta: { callId } };
      input.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args, ...meta } }) + "\n");
      expect(await until(() => answerOf(id), 15000)).toBeTruthy();
      const result = answerOf(id).result;
      return { isError: result.isError === true, text: result.content.map((c) => c.text).join("\n") };
    },
    findings: () => JSON.parse(readFileSync(findingsPath, "utf8")),
  };
}
const SAVE_NONE = { answered: "no", findings: [] };
const GUARD_REFUSAL = "This call was not allowed by the research guard, so nothing was done.";

describe("the nested web server with a hook log", () => {
  it("open_page with no allow record is refused: no page is fetched", async () => {
    const s = webSession();
    const r = await s.call("open_page", { url: "https://pages.example/a" }, "e1");
    expect(r.isError).toBe(true);
    expect(r.text.split("\n")[0]).toBe(GUARD_REFUSAL);
    expect(s.calls).toEqual([]);
  });
  it("save_findings with no allow record is refused: the findings file is unchanged", async () => {
    const s = webSession();
    const before = readFileSync(s.findingsPath, "utf8");
    const r = await s.call("save_findings", SAVE_NONE, "e1");
    expect(r.isError).toBe(true);
    expect(r.text.split("\n")[0]).toBe(GUARD_REFUSAL);
    expect(readFileSync(s.findingsPath, "utf8")).toBe(before);
  });
  it("one allow record pays for one call: the second save_findings with the same id is refused", async () => {
    const s = webSession();
    appendFileSync(s.hookLog, rec(MCP_SAVE, "e1"));
    const first = await s.call("save_findings", SAVE_NONE, "e1");
    expect(first.isError).toBe(false);
    const second = await s.call("save_findings", SAVE_NONE, "e1");
    expect(second.isError).toBe(true);
    expect(second.text.split("\n")[0]).toBe(GUARD_REFUSAL);
  });
  it("the record of the other tool does not pay; a deny record does not pay", async () => {
    const s = webSession();
    appendFileSync(s.hookLog, rec(MCP_OPEN, "e1") + rec(MCP_SAVE, "e2", false));
    expect((await s.call("save_findings", SAVE_NONE, "e2")).text.split("\n")[0]).toBe(GUARD_REFUSAL);
    expect((await s.call("save_findings", SAVE_NONE, "e1")).text.split("\n")[0]).toBe(GUARD_REFUSAL);
    const open = await s.call("open_page", { url: "https://pages.example/a" }, "e1");
    expect(open.text.split("\n")[0]).not.toBe(GUARD_REFUSAL);
    expect(s.calls.length).toBeGreaterThan(0);
  });
  it("a record that is written after the first refusal is used by the next call", async () => {
    const s = webSession();
    expect((await s.call("save_findings", SAVE_NONE, "e1")).isError).toBe(true);
    appendFileSync(s.hookLog, rec(MCP_SAVE, "e1"));
    expect((await s.call("save_findings", SAVE_NONE, "e1")).isError).toBe(false);
  });
  it("a hook log that is missing or not readable refuses", async () => {
    const s = webSession({ hookLog: join(base, "never-made.jsonl"), withLog: false });
    expect((await s.call("save_findings", SAVE_NONE, "e1")).text.split("\n")[0]).toBe(GUARD_REFUSAL);
    writeFileSync(s.hookLog, "garbage\n");
    expect((await s.call("save_findings", SAVE_NONE, "e1")).text.split("\n")[0]).toBe(GUARD_REFUSAL);
  });
  it("the refusal still carries no page text and the other tools stay unknown", async () => {
    const s = webSession();
    expect((await s.call("read_record", {})).text).toContain("Unknown tool");
  });
  it("without a hook log the server behaves as before (no guard, no callId needed)", async () => {
    const s = webSession({ hookLog: null });
    expect((await s.call("save_findings", SAVE_NONE)).isError).toBe(false);
    expect((await s.call("save_findings", SAVE_NONE)).isError).toBe(false);
  });

  // Release C, batch C4: one allow record per call, matched by the id Codex sends as _meta.callId (it is the hook's tool_use_id).
  it("C4: a call with no callId is refused even when an allow record is unused", async () => {
    const s = webSession();
    appendFileSync(s.hookLog, rec(MCP_SAVE, "e1"));
    expect((await s.call("save_findings", SAVE_NONE)).text.split("\n")[0]).toBe(GUARD_REFUSAL);
    expect((await s.call("save_findings", SAVE_NONE, "e1")).isError).toBe(false);
  });
  it("C4: a callId that is not a text, or empty, is refused", async () => {
    const s = webSession();
    appendFileSync(s.hookLog, rec(MCP_SAVE, "e1"));
    for (const [i, bad] of [42, "", null, { id: "e1" }, ["e1"]].entries()) {
      const id = 90 + i;
      s.rawCall(id, "save_findings", SAVE_NONE, { callId: bad });
      expect(await until(() => s.answerOf(id))).toBeTruthy();
      expect(s.answerOf(id).result.isError).toBe(true);
    }
    expect((await s.call("save_findings", SAVE_NONE, "e1")).isError).toBe(false);
  });
  it("C4: an unused allow record of ANOTHER call does not pay for this call (id must match)", async () => {
    const s = webSession();
    appendFileSync(s.hookLog, rec(MCP_SAVE, "e1"));
    const r = await s.call("save_findings", SAVE_NONE, "e2");
    expect(r.isError).toBe(true);
    expect(r.text.split("\n")[0]).toBe(GUARD_REFUSAL);
    expect((await s.call("save_findings", SAVE_NONE, "e1")).isError).toBe(false);
  });
  it("C4: an allow record with the right id but the other tool name does not pay", async () => {
    const s = webSession();
    appendFileSync(s.hookLog, rec(MCP_OPEN, "e1"));
    expect((await s.call("save_findings", SAVE_NONE, "e1")).text.split("\n")[0]).toBe(GUARD_REFUSAL);
  });
  it("C4: an id is consumed once across tools: the same id cannot pay for open_page after save_findings", async () => {
    const s = webSession();
    appendFileSync(s.hookLog, rec(MCP_SAVE, "e1") + rec(MCP_OPEN, "e1"));
    expect((await s.call("save_findings", SAVE_NONE, "e1")).isError).toBe(false);
    expect((await s.call("open_page", { url: "https://pages.example/a" }, "e1")).text.split("\n")[0]).toBe(GUARD_REFUSAL);
    expect(s.calls).toEqual([]);
  });
  it("C4: the id is compared the way the hook wrote it (line breaks become spaces, 120 characters)", async () => {
    const s = webSession();
    const long = "x".repeat(150);
    appendFileSync(s.hookLog, rec(MCP_SAVE, "a b") + rec(MCP_SAVE, "x".repeat(120)));
    expect((await s.call("save_findings", SAVE_NONE, "a\nb")).isError).toBe(false);
    expect((await s.call("save_findings", SAVE_NONE, long)).isError).toBe(false);
  });
});

describe("--hop-hook-log on the command line", () => {
  it("parseCli reads it", () => {
    expect(parseCli(["--as", "me", "--hop-web", "--hop-hook-log", "/tmp/h.jsonl"], {}).hopHookLogPath).toBe("/tmp/h.jsonl");
    expect(parseCli(["--as", "me"], {}).hopHookLogPath).toBeUndefined();
  });
  function nested(extra, withLog = true) {
    const dir = mkdtempSync(join(base, "n-"));
    const toolsFile = join(dir, "tools.json");
    writeFileSync(toolsFile, '{"tools":[]}');
    const hookLog = join(dir, "hook.jsonl");
    if (withLog) writeFileSync(hookLog, "");
    const args = [CONNECTOR, "--hop", HOP, "--turn", TURN, "--hop-tools", toolsFile, "--hop-findings", join(dir, "findings.json"), "--hop-addresses", join(dir, "search-addresses"), ...extra(hookLog)];
    const proc = spawn(process.execPath, args, { env: { PATH: process.env.PATH, HOME: base, GILB_HOME: base, TMPDIR: base }, stdio: ["pipe", "pipe", "pipe"] });
    procs.push(proc);
    let out = "";
    let err = "";
    proc.stdout.on("data", (c) => (out += c));
    proc.stderr.on("data", (c) => (err += c));
    proc.stdin.on("error", () => undefined);
    const closed = new Promise((resolve) => proc.on("close", (code) => resolve(code)));
    return { proc, closed, out: () => out, err: () => err, hookLog, dir };
  }
  it("the nested process with --hop-web --hop-hook-log: refused without a record, served with one", async () => {
    const n = nested((log) => ["--hop-web", "--hop-hook-log", log]);
    const ask = async (id) => {
      n.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "save_findings", arguments: SAVE_NONE, _meta: { callId: "e1" } } }) + "\n");
      expect(await until(() => n.out().includes(`"id":${id}`))).toBe(true);
      return n.out().split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === id).result;
    };
    expect((await ask(1)).isError).toBe(true);
    appendFileSync(n.hookLog, rec(MCP_SAVE, "e1"));
    expect((await ask(2)).isError).toBeFalsy();
    n.proc.stdin.end();
    expect(await Promise.race([n.closed, sleep(10000).then(() => "still running")])).toBe(0);
  }, 30000);
  it("--hop-hook-log without --hop-web: exit 2", async () => {
    const n = nested((log) => ["--hop-hook-log", log]);
    expect(await Promise.race([n.closed, sleep(10000).then(() => "still running")])).toBe(2);
    expect(n.err().length).toBeGreaterThan(0);
  }, 30000);
});

// ---------------------------------------------------------------- whole runs, with a fake codex that runs the hook command for real

function door({ system = "You are Agent.Research. STANDING-MARKER" } = {}) {
  const posts = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const path = req.url.replace(/^.*\/claude-code\//, "");
    posts.push({ path, body });
    let answer;
    if (path === "context") answer = { system: "You talk with one signed-in person.", tools: [], research: RESEARCH };
    else if (body.name === "hop_done") answer = { result: JSON.stringify({ closed: true }) };
    else if (body.name === RESEARCH_TOOL_NAME) {
      answer = { hop: { id: HOP, via: "ask_agent_research", role: "Agent.Research", task: "Find sources. WEBFLOW", system, tools: [], answer: { role: "Agent.Research" }, web: { v: 1 } } };
    } else answer = { result: JSON.stringify({ ok: true }) };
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

const closedHops = (d) => d.posts.filter((p) => p.body.name === "hop_done" && p.body.hop?.id === HOP);

/** One research run on the fake codex. `steps` is the fake's script. */
async function codexResearch(steps, { env: extraEnv = {}, connectOpts = {}, web = true, version = "0.174.0", setup } = {}) {
  const d = await door();
  const codexLog = join(base, "codex.log");
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  if (setup) setup(home);
  const input = new PassThrough();
  const output = new PassThrough();
  output.setEncoding("utf8");
  let out = "";
  output.on("data", (c) => (out += c));
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    GILB_HOME: home,
    TMPDIR: base,
    TEMP: base,
    TMP: base,
    GILB_CONNECTOR_COMPUTER_MODULE: FAKE_COMPUTER,
    FAKE_CODEX_LOG: codexLog,
    FAKE_CODEX_VERSION: version,
    FAKE_CODEX_BANNER: "1",
    ...(web ? { FAKE_CODEX_FEATURES_WEB: "1" } : {}),
    FAKE_CODEX_WEBFLOW: JSON.stringify(steps),
    ...extraEnv,
  };
  const session = connector.startConnector({ input, output, origin: d.origin, as: "me", turnId: TURN, claudeBin: FAKE_CLAUDE, codexBin: FAKE_CODEX, hopCli: "codex", env, ...connectOpts });
  const box = { session };
  boxes.push(box);
  const answer = (id) => out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === id);
  const call = async (id, name, args) => {
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }) + "\n");
    expect(await until(() => answer(id), 60000)).toBeTruthy();
    const result = answer(id).result;
    const text = result.content[0].text;
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { isError: result.isError === true, text, json };
  };
  const r = await call(1, RESEARCH_TOOL_NAME, BRIEF);
  expect(await until(() => closedHops(d).length === 1)).toBe(true);
  return { d, r, log: () => rows(codexLog), codexLog };
}
const execRun = (x) => x.log().find((row) => row.event === "exec");

const OPEN = { tool: "open_page", args: { url: "https://listed.invalid/a" } };
const SAVE = { tool: "save_findings", args: { answered: "no", findings: [] } };
const SEARCH = { q: "tower heights", urls: ["https://listed.invalid/a"] };
const NO_FINDINGS_SHAPE = { role: "Agent.Research", answered: "no", findings: [], dropped: 0, opened: [], note: FINDINGS_NOTE };

describe("a research run on Codex", () => {
  it("happy path: search, open_page, save_findings; the hook ran for each call; the answer is the saved file", async () => {
    const x = await codexResearch([{ text: "Looking." }, { search: SEARCH }, { mcp: OPEN }, { mcp: SAVE }]);
    expect(x.r.isError).toBe(false);
    expect(x.r.json).toEqual(NO_FINDINGS_SHAPE);
    const hooks = x.log().filter((row) => row.event === "hook");
    expect(hooks.map((h) => [h.tool, h.allowed, h.code])).toEqual([["webrun", true, 0], [MCP_OPEN, true, 0], [MCP_SAVE, true, 0]]);
    // The nested server was given the open_page of an address the search returned: it got past the list (and failed at the name lookup).
    const mcp = x.log().filter((row) => row.event === "mcp");
    expect(mcp.map((m) => m.tool)).toEqual(["open_page", "save_findings"]);
    expect(mcp[0].text).not.toContain("Open only an address a search in this run returned");
    expect(mcp[0].text).not.toContain("not allowed by the research guard");
    expect(mcp[1].isError).toBe(false);
    expect(closedHopsOf(x)).toBe(1);
  }, 60000);
  const closedHopsOf = (x) => closedHops(x.d).length;

  it("the argv and the files: cached search, the bypass flag, the hook command, the hook log in the nested args, the folder is gone", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: SAVE }]);
    const run = execRun(x);
    const argv = run.argv;
    expect(argv).toContain("--dangerously-bypass-hook-trust");
    expect(argv).toContain('web_search="cached"');
    expect(argv).not.toContain('web_search="disabled"');
    const hookArg = argv.find((a) => a.startsWith("hooks.PreToolUse="));
    expect(hookArg).toContain("--codex-web-hook");
    expect(hookArg).toContain('onFailure="block"');
    const nestedArgs = JSON.parse(argv.find((a) => a.startsWith("mcp_servers.GilbPlatform.args=")).slice("mcp_servers.GilbPlatform.args=".length).replace(/^\[/, "[")) ;
    expect(nestedArgs).toContain("--hop-web");
    const logPath = nestedArgs[nestedArgs.indexOf("--hop-hook-log") + 1];
    expect(logPath.endsWith("hook.jsonl")).toBe(true);
    for (const banned of ["--vault", "--profile", "--as", "--agent", "--origin", "--claude"]) expect(nestedArgs).not.toContain(banned);
    // Only the three tools' features: hooks and multi_agent_v2 stay on, so they are not in the disabled list.
    expect(argv.filter((a) => a.startsWith("features.hooks") || a === "features.multi_agent_v2.disable_native_tools=true").length).toBeGreaterThan(0);
    expect(run.instructions).toContain("STANDING-MARKER");
    expect(run.prompt.startsWith("Find sources. WEBFLOW")).toBe(true);
    expect(run.prompt).toContain("save the findings you have with save_findings and stop");
    expect(run.hasCodexApiKey).toBe(false);
    expect(existsSync(logPath)).toBe(false);
  }, 60000);

  it("the deny path really blocks: a web open makes no item, the run goes on and answers", async () => {
    const x = await codexResearch([{ webOpen: "https://example.com" }, { search: SEARCH }, { mcp: SAVE }]);
    expect(x.r.isError).toBe(false);
    expect(x.r.json).toEqual(NO_FINDINGS_SHAPE);
    const hooks = x.log().filter((row) => row.event === "hook");
    expect(hooks[0]).toMatchObject({ tool: "webrun", allowed: false, code: 2, stdout: "PROFILE BANNER\n" });
    expect(hooks[0].stderr.trim()).toBe("only a web search is allowed");
    expect(hooks.slice(1).every((h) => h.allowed)).toBe(true);
  }, 60000);

  it("a skipped hook: a search item with no hook record is stopped, no findings", async () => {
    const x = await codexResearch([{ search: { ...SEARCH, noHook: true } }, { wait: true }]);
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(`${STOPPED}the guard did not run.`);
    expect(x.r.json.findings).toBeUndefined();
  }, 60000);
  it("a skipped hook on the second search only: stopped as a web call the guard did not allow", async () => {
    const x = await codexResearch([{ search: SEARCH }, { search: { ...SEARCH, noHook: true } }, { wait: true }]);
    expect(x.r.json.reason).toBe(`${STOPPED}a web call the guard did not allow.`);
  }, 60000);
  it("a file_change item: stopped, and the findings saved before it are not returned", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: SAVE }, { fileChange: true }, { wait: true }]);
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(`${STOPPED}an item that is not part of a research run.`);
    expect(x.r.json.findings).toBeUndefined();
    expect(x.r.json.answered).toBeUndefined();
  }, 60000);
  it("a search whose item says another action: stopped", async () => {
    const x = await codexResearch([{ search: { ...SEARCH, action: { type: "other" } } }, { wait: true }]);
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(`${STOPPED}a web call the guard did not allow.`);
  }, 60000);
  it("a second open_page with no hook record: stopped (and the nested server would have refused it)", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: OPEN }, { mcp: { ...OPEN, noHook: true } }, { wait: true }]);
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(`${STOPPED}a tool call the guard did not allow.`);
  }, 60000);
  it("an unexpected error event: stopped", async () => {
    const x = await codexResearch([{ error: "Reconnecting... 1/5" }, { wait: true }]);
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(`${STOPPED}an unexpected error from Codex.`);
  }, 60000);
  it("the stop is logged in one line without the brief", async () => {
    const spy = vi.spyOn(process.stderr, "write");
    await codexResearch([{ fileChange: true }, { wait: true }]);
    const lines = spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("research run") && l.includes("stopped:"));
    expect(lines).toEqual([`gilb-connector: research run ${HOP} stopped: an item that is not part of a research run\n`]);
    for (const text of [BRIEF.question, BRIEF.purpose, "WEBFLOW", "STANDING-MARKER"]) expect(lines[0]).not.toContain(text);
  }, 60000);

  it("a version other than 0.174: the 0.174 message, and codex exec is never started", async () => {
    const x = await codexResearch([{ wait: true }], { version: "0.167.2" });
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe("Research on Codex needs Codex 0.174 (this computer has 0.167.2). Update Codex, or use Claude Code for research.");
    expect(x.log().some((row) => row.event === "exec")).toBe(false);
  }, 60000);
  // Release C, batch C4: nothing of the person's own Codex setup is loaded into a research run.
  const HOOKS_REFUSAL = (file) => `Research on Codex cannot run while your Codex has its own hooks (${file}). Use Claude Code for research, or remove those hooks.`;
  it("C4: a hooks.json in the person's Codex home refuses the run; codex exec is never started; nothing ran", async () => {
    const file = join(base, "home", ".codex", "hooks.json");
    const x = await codexResearch([{ text: "Done." }], { setup: (home) => { mkdirSync(join(home, ".codex"), { recursive: true }); writeFileSync(join(home, ".codex", "hooks.json"), "{}"); } });
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(HOOKS_REFUSAL(file));
    expect(x.log().some((row) => row.event === "exec")).toBe(false);
  }, 60000);
  it("C4: CODEX_HOME is honoured: its hooks.json refuses, the default ~/.codex one does not matter", async () => {
    const custom = join(base, "custom-codex-home");
    const x = await codexResearch([{ text: "Done." }], { env: { CODEX_HOME: custom }, setup: (home) => { mkdirSync(custom, { recursive: true }); writeFileSync(join(custom, "hooks.json"), "{}"); mkdirSync(join(home, ".codex"), { recursive: true }); } });
    expect(x.r.json.reason).toBe(HOOKS_REFUSAL(join(custom, "hooks.json")));
    expect(x.log().some((row) => row.event === "exec")).toBe(false);
  }, 60000);
  it("C4: an AGENTS.md of the person's Codex home refuses the run (Codex has no switch to leave it out)", async () => {
    const file = join(base, "home", ".codex", "AGENTS.md");
    const x = await codexResearch([{ text: "Done." }], { setup: (home) => { mkdirSync(join(home, ".codex"), { recursive: true }); writeFileSync(join(home, ".codex", "AGENTS.md"), "Always answer in French."); } });
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(`Research on Codex cannot run while your Codex has its own instructions (${file}). Use Claude Code for research, or remove that file.`);
    expect(x.log().some((row) => row.event === "exec")).toBe(false);
  }, 60000);
  it("C4: without those files the run goes ahead and carries the isolation flags", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: SAVE }], { setup: (home) => mkdirSync(join(home, ".codex"), { recursive: true }) });
    expect(x.r.isError).toBe(false);
    const argv = execRun(x).argv;
    for (const flag of ["skills.include_instructions=false", "skills.bundled.enabled=false", "project_doc_max_bytes=0", "project_root_markers=[]"]) {
      expect(argv.some((a, i) => a === flag && argv[i - 1] === "-c")).toBe(true);
    }
  }, 60000);
  it("C4: an MCP call whose callId is not the hook's id is refused by the nested server (and the findings file stays empty)", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: { ...SAVE, callId: "not-the-hook-id" } }]);
    const mcp = x.log().filter((row) => row.event === "mcp");
    expect(mcp[0].isError).toBe(true);
    expect(mcp[0].text).toContain("not allowed by the research guard");
  }, 60000);
  it("C4: an MCP call with no callId at all is refused by the nested server", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: { ...SAVE, noCallId: true } }]);
    const mcp = x.log().filter((row) => row.event === "mcp");
    expect(mcp[0].isError).toBe(true);
    expect(mcp[0].text).toContain("not allowed by the research guard");
  }, 60000);
  it("a feature list without hooks: refused with the feature-list sentence", async () => {
    const x = await codexResearch([{ wait: true }], { web: false });
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe("This Codex version's feature list is not one the connector knows, so the hand-off was stopped.");
    expect(x.log().some((row) => row.event === "exec")).toBe(false);
  }, 60000);
  it("not signed in with ChatGPT: the same refusal as a plain hand-off", async () => {
    const x = await codexResearch([{ wait: true }], { env: { FAKE_CODEX_AUTH_MODE: "apikey" } });
    expect(x.r.json.reason).toContain("Codex is not signed in with ChatGPT");
    expect(x.log().some((row) => row.event === "exec")).toBe(false);
  }, 60000);

  it("the time limit still gives the findings saved so far", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: SAVE }, { wait: true }], { connectOpts: { hopMaxMs: 7000 } });
    expect(x.r.isError).toBe(false);
    expect(x.r.json).toEqual(NO_FINDINGS_SHAPE);
  }, 60000);
  it("a stopped run that does not die is still an error at the time limit, never the saved findings", async () => {
    const x = await codexResearch([{ search: SEARCH }, { mcp: SAVE }, { fileChange: true }, { wait: true }], {
      env: { FAKE_CODEX_IGNORE_SIGTERM: "1" },
      connectOpts: { hopMaxMs: 7000, hopKillGraceMs: 60000 },
    });
    const pid = execRun(x)?.pid;
    if (pid) closers.push(() => { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } });
    expect(x.r.isError).toBe(true);
    expect(x.r.json.reason).toBe(`${STOPPED}an item that is not part of a research run.`);
    expect(x.r.json.findings).toBeUndefined();
  }, 60000);
});
