// @vitest-environment node
// Bridge 0.5.9: the person chooses a model per job kind (coding, writing, reading). Each kind is one helper agent of the turn (coder, writer, reader),
// started through --agents with the chosen model; code turns and plan (chat) turns may have them (a plan turn: writing and reading only).
// Hermetic: the stand-in `claude` (fake-claude.mjs). Nothing here starts the real Claude Code.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, CODE_TOOLS, FILES_ONLY_TOOLS, WEB_TOOLS, CODER_STANDARDS_SENTENCE, BUILTIN_AGENT_TYPES } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";

// The wording the brief fixes. Written out here on purpose: a change to the bridge's text must turn these red.
const CODING_SENTENCE = "Hand each coding job to the coder agent with a detailed brief (files, exact change, checks to run). Then check its work yourself: read the diff and run the checks. Do the planning, reviewing and talking to the person yourself. Put the Agent.Coder rules that apply, and the library units to reuse, into each brief by link and by their text, because the coder cannot read links.";
const WRITING_SENTENCE = "When your instructions do not hand a text to a named agent, hand each text written for people (copy, a letter, a web page, a description) to the writer agent, with a brief that gives the audience, the purpose, the voice, the facts to use and the length. It knows only your brief. Check its text against the facts yourself before you show it. Write short chat answers yourself.";
const READING_SENTENCE = "When your instructions do not hand the research to a named agent, hand web research and the reading of many pages or files to the reader agent, with a brief that says what to find and what to report. It knows only your brief. Check what it reports before you rely on it: each fact must name its source.";
const NO_MODEL_SENTENCE = "Never pass a model when you start an agent: the person chose each agent's model.";
const SENTENCES = { coding: CODING_SENTENCE, writing: WRITING_SENTENCE, reading: READING_SENTENCE };
const WRITER_DESC = "Writes text for people from a brief: copy, letters, web pages, descriptions.";
const WRITER_PROMPT = "You write text for people from a brief. The brief gives the audience, the purpose, the voice, the facts and the length. Use only the facts in the brief: never invent a fact, a number, a name or a quote. If the brief lacks something you need, say what is missing instead of guessing. Reply with the text only, then one line listing anything you were unsure about.";
const READER_DESC = "Searches the web and reads pages and files, then reports the findings with their sources.";
const READER_PROMPT = "You find and read, from a brief that says what to find and what to report. Report only what you read: give the source (page address or file path) of each fact, quote exact figures, and say plainly what you could not find or could not open. Do not write or change any file. Keep the report short: findings first, then the sources.";
const READER_CODE_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch"];
const AGENT_OF = { coding: "coder", writing: "writer", reading: "reader" };

let dir;
let bridge;
let base;
let logFile;

/** access: "folder" (full folder mode), "files-only" (Windows folder mode) or "computer". */
async function start({ access = "folder", env = {}, bridgeOpts = {} } = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-helpers-")));
  logFile = path.join(dir, "claude.log");
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  bridge = createBridge({
    port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: access === "files-only" ? "win32" : "darwin", workspace: ws,
    ...(access === "computer" ? { fullAccess: true } : {}),
    env: { ...process.env, FAKE_CLAUDE_LOG: logFile, ...env },
    ...bridgeOpts,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  return (await res.json()).secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
});

const logRows = (event) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
const runs = () => logRows("run");
const after = (argv, flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
const agentsOf = (run) => JSON.parse(after(run.argv, "--agents"));

async function turn(secret, extra) {
  const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }) });
  if (res.status !== 200) return { status: res.status, json: await res.json().catch(() => null), events: [] };
  const events = [];
  for (const blk of (await res.text()).split("\n\n")) {
    const e = /event: (.*)/.exec(blk)?.[1];
    const d = /data: (.*)/.exec(blk)?.[1];
    if (e) events.push([e, JSON.parse(d)]);
  }
  return { status: 200, events, message: events.find((e) => e[0] === "message")?.[1], error: events.find((e) => e[0] === "error")?.[1] };
}
const ask = (...asks) => `ASKJSON:${JSON.stringify(asks)}`;

const KINDS = ["coding", "writing", "reading"];
/** The turn kinds a helper map can be sent with. coding is not for plan turns. */
const TURN_KINDS = [
  { name: "plan", access: "folder", body: {}, kinds: ["writing", "reading"] },
  { name: "code folder", access: "folder", body: { mode: "code" }, kinds: KINDS },
  { name: "code files-only", access: "files-only", body: { mode: "code" }, kinds: KINDS },
  { name: "code computer", access: "computer", body: { mode: "code" }, kinds: KINDS },
];
const subsets = (kinds) => {
  const out = kinds.map((k) => [k]);
  if (kinds.length > 1) out.push([...kinds]);
  return out;
};
const MODEL_FOR = { coding: "fable", writing: "opus", reading: "haiku" };
const mapOf = (kinds, models = MODEL_FOR) => Object.fromEntries(kinds.map((k) => [k, models[k]]));

describe("the request: helpers", () => {
  it("a bad helpers value is a plain 400 and nothing is started", async () => {
    const secret = await start();
    const bad = ["x", 5, true, null, [], [["coding", "opus"]], { coding: "opus", extra: "opus" }, { cod: "opus" }, { writing: 5 }, { writing: null }, { writing: "" }, { reading: "gpt-9" }, { writing: "claude-" }, { writing: ["opus"] }];
    for (const helpers of bad) {
      for (const body of [{}, { mode: "code" }]) {
        const r = await turn(secret, { ...body, helpers });
        expect(r.status, JSON.stringify(helpers)).toBe(400);
        expect(typeof r.json.error).toBe("string");
        expect(r.json.error.length).toBeGreaterThan(8);
      }
    }
    expect(runs()).toHaveLength(0);
  });

  it("the sentences: a non-object or an unknown key, and a bad model", async () => {
    const secret = await start();
    expect((await turn(secret, { helpers: "x" })).json).toEqual({ error: "helpers must be an object with coding, writing and reading." });
    expect((await turn(secret, { helpers: { speaking: "opus" } })).json).toEqual({ error: "helpers must be an object with coding, writing and reading." });
    expect((await turn(secret, { helpers: { writing: "gpt-9" } })).json).toEqual({ error: "That model is not allowed." });
  });

  it("coding is for code turns only; writing and reading are for code and plan turns", async () => {
    const secret = await start();
    const r = await turn(secret, { helpers: { coding: "opus" } });
    expect([r.status, r.json]).toEqual([400, { error: "helpers.coding is only for code turns." }]);
    const r2 = await turn(secret, { mode: "chat", helpers: { coding: "opus" } });
    expect(r2.status).toBe(400);
    expect((await turn(secret, { helpers: { writing: "opus", reading: "sonnet" } })).status).toBe(200);
    expect((await turn(secret, { mode: "code", helpers: { coding: "opus", writing: "opus", reading: "sonnet" } })).status).toBe(200);
    expect((await turn(secret, { helpers: {} })).status).toBe(200);
    expect((await turn(secret, { mode: "code", helpers: {} })).status).toBe(200);
  });

  it("a hand-off and a research web turn refuse helpers", async () => {
    const secret = await start();
    const sentence = { error: "Helpers are only for chat and code turns." };
    const hop = await turn(secret, { parentTurnId: "0123456789abcdef", prompt: "HOP", tools: [], helpers: { writing: "opus" } });
    expect([hop.status, hop.json]).toEqual([400, sentence]);
    const hopCoding = await turn(secret, { parentTurnId: "0123456789abcdef", prompt: "HOP", tools: [], helpers: { coding: "opus" } });
    expect([hopCoding.status, hopCoding.json]).toEqual([400, sentence]);
    const web = await turn(secret, { web: 1, parentTurnId: "0123456789abcdef", prompt: "WEB", tools: [], helpers: { reading: "opus" } });
    expect([web.status, web.json]).toEqual([400, sentence]);
  });

  it("delegateCoding true alone gives the coder with sonnet; helpers.coding names the model; helpers.coding wins over delegateCoding", async () => {
    const secret = await start();
    await turn(secret, { mode: "code", delegateCoding: true });
    await turn(secret, { mode: "code", helpers: { coding: "fable" } });
    await turn(secret, { mode: "code", delegateCoding: true, helpers: { coding: "haiku" } });
    await turn(secret, { mode: "code", delegateCoding: false, helpers: { coding: "opus" } });
    await turn(secret, { mode: "code", delegateCoding: true, helpers: { writing: "opus" } });
    const all = runs().map(agentsOf);
    expect(all[0].coder.model).toBe("sonnet");
    expect(all[1].coder.model).toBe("fable");
    expect(all[2].coder.model).toBe("haiku");
    expect(all[3].coder.model).toBe("opus");
    expect(Object.keys(all[4])).toEqual(["coder", "writer"]);
    expect(all[4].coder.model).toBe("sonnet");
    for (const a of all) expect(a).not.toHaveProperty("sonnet-coder");
  });

  it("a plan turn with delegateCoding true is still refused", async () => {
    const secret = await start();
    const r = await turn(secret, { delegateCoding: true });
    expect([r.status, r.json]).toEqual([400, { error: "delegateCoding is only for code turns." }]);
  });
});

describe("--agents, --tools and the prompt of a turn with helpers", () => {
  for (const tk of TURN_KINDS) {
    for (const kinds of subsets(tk.kinds)) {
      it(`${tk.name}: ${kinds.join("+")}`, async () => {
        const secret = await start({ access: tk.access });
        await turn(secret, { ...tk.body, helpers: mapOf(kinds) });
        const run = runs()[0];
        const agents = agentsOf(run);
        expect(Object.keys(agents)).toEqual(kinds.map((k) => AGENT_OF[k]));
        for (const k of kinds) expect(agents[AGENT_OF[k]].model).toBe(MODEL_FOR[k]);
        if (kinds.includes("writing")) {
          expect(agents.writer).toEqual({ description: WRITER_DESC, prompt: WRITER_PROMPT, model: "opus", tools: [] });
        }
        if (kinds.includes("reading")) {
          const want = tk.name === "plan" ? WEB_TOOLS : READER_CODE_TOOLS;
          expect(agents.reader).toEqual({ description: READER_DESC, prompt: READER_PROMPT, model: "haiku", tools: want });
          for (const bad of ["Bash", "Edit", "Write", "NotebookEdit", "Agent"]) expect(agents.reader.tools).not.toContain(bad);
        }
        if (kinds.includes("coding")) {
          expect(agents.coder.description).toBe("Writes and changes code from a detailed brief, then reports what it changed and the checks it ran.");
          expect(agents.coder.prompt).toMatch(/^You write and change code from a brief\. Work only inside the folder/);
          if (tk.access === "computer") expect(agents.coder).not.toHaveProperty("tools");
          else expect(agents.coder.tools).toEqual(tk.access === "files-only" ? FILES_ONLY_TOOLS : CODE_TOOLS);
        }
        // the subagent tool is in --tools (computer turns have no --tools)
        const tools = after(run.argv, "--tools");
        if (tk.access === "computer") expect(tools).toBeUndefined();
        else if (tk.name === "plan") expect(tools).toBe("WebSearch,WebFetch,Agent");
        else expect(tools).toBe([...(tk.access === "files-only" ? FILES_ONLY_TOOLS : CODE_TOOLS), ...WEB_TOOLS, "Agent"].join(","));
      });
    }
  }

  it("every model: the four aliases and a full model name reach the agent as written", async () => {
    const secret = await start();
    for (const model of ["opus", "sonnet", "haiku", "fable", "claude-opus-5-5"]) {
      await turn(secret, { mode: "code", helpers: { coding: model, writing: model, reading: model } });
      await turn(secret, { helpers: { writing: model, reading: model } });
    }
    const all = runs().map(agentsOf);
    expect(all).toHaveLength(10);
    ["opus", "sonnet", "haiku", "fable", "claude-opus-5-5"].forEach((m, i) => {
      expect(Object.values(all[2 * i]).map((a) => a.model)).toEqual([m, m, m]);
      expect(Object.values(all[2 * i + 1]).map((a) => a.model)).toEqual([m, m]);
    });
  });

  it("the system prompt has each kind's sentence exactly when the kind is on, and the model sentence when any is on", async () => {
    for (const tk of TURN_KINDS) {
      const secret = await start({ access: tk.access });
      const sets = [[], ...subsets(tk.kinds)];
      for (const kinds of sets) await turn(secret, { ...tk.body, ...(kinds.length ? { helpers: mapOf(kinds) } : {}) });
      runs().forEach((run, i) => {
        const kinds = sets[i];
        const sys = after(run.argv, tk.name === "plan" ? "--system-prompt" : "--append-system-prompt");
        for (const k of KINDS) {
          expect(sys.includes(SENTENCES[k]), `${tk.name} ${kinds.join("+") || "none"} ${k}`).toBe(kinds.includes(k));
          expect(sys.split(SENTENCES[k]).length - 1).toBeLessThanOrEqual(1);
        }
        expect(sys.includes(NO_MODEL_SENTENCE), `${tk.name} ${kinds.join("+") || "none"} model sentence`).toBe(kinds.length > 0);
      });
      await bridge.close();
      bridge = undefined;
      await removeTestDir(dir);
    }
  });

  it("a plan turn adds the sentences after the page's system text, each after a blank line; with none the system text is untouched", async () => {
    const secret = await start();
    await turn(secret, { system: "SYS", helpers: { writing: "opus", reading: "haiku" } });
    await turn(secret, { system: "SYS" });
    const [withH, without] = runs();
    expect(after(withH.argv, "--system-prompt")).toBe(`SYS\n\n${WRITING_SENTENCE}\n\n${READING_SENTENCE}\n\n${NO_MODEL_SENTENCE}`);
    expect(after(without.argv, "--system-prompt")).toBe("SYS");
  });

  it("a code turn: standards, then the helper sentences in order, then the model sentence", async () => {
    const secret = await start();
    await turn(secret, { mode: "code", helpers: { coding: "opus", writing: "opus", reading: "opus" } });
    const sys = after(runs()[0].argv, "--append-system-prompt");
    expect(sys).toContain(` ${CODER_STANDARDS_SENTENCE} ${CODING_SENTENCE} ${WRITING_SENTENCE} ${READING_SENTENCE} ${NO_MODEL_SENTENCE}`);
  });

  it("a plan turn with no helper has exactly today's argument list", async () => {
    const secret = await start();
    await turn(secret, { system: "SYS", prompt: "hello" });
    const argv = runs()[0].argv.map((a, i, all) => (all[i - 1] === "--session-id" ? "<session>" : all[i - 1] === "--mcp-config" ? "<mcp>" : a));
    expect(argv).toEqual(["-p", "--output-format", "stream-json", "--verbose", "--tools", "WebSearch,WebFetch", "--strict-mcp-config", "--mcp-config", "<mcp>", "--allowedTools", "mcp__gilb", "--permission-mode", "manual", "--permission-prompts", "host", "--permission-prompt-tool", "mcp__gilb__bridge_approve", "--disable-slash-commands", "--restricted", "--system-prompt", "SYS", "--system-prompt-snapshot", "off", "--session-id", "<session>"]);
  });

  it("the settings of a code turn deny the built-in agent types whenever any helper is on (writing alone too), and not otherwise", async () => {
    const secret = await start();
    await turn(secret, { mode: "code", helpers: { writing: "opus" } });
    await turn(secret, { mode: "code", helpers: { reading: "opus" } });
    await turn(secret, { mode: "code" });
    const rules = (r) => JSON.parse(after(r.argv, "--settings")).permissions.deny;
    const [w, rd, none] = runs();
    expect(rules(w)).toContain("Agent(general-purpose)");
    expect(rules(w)).toContain("Task(claude-code-guide)");
    expect(rules(rd)).toContain("Agent(Explore)");
    expect(rules(none).filter((x) => /^(Agent|Task)\(/.test(x))).toEqual([]);
  });

  it("the init check lets the subagent tool through whenever any helper is on", async () => {
    const secret = await start({ env: { FAKE_INIT_TOOLS: JSON.stringify(["Task", "mcp__gilb__list_vaults"]) } });
    expect((await turn(secret, { mode: "code" })).error).toBeDefined();
    expect((await turn(secret, { mode: "code", helpers: { writing: "opus" } })).message).toBeDefined();
    expect((await turn(secret, { mode: "code", helpers: { reading: "opus" } })).message).toBeDefined();
  });
});

describe("approval of the helper agents", () => {
  const MSG = (names) => `Only these agents may be started in this turn: ${names}.`;
  const decisions = () => logRows("askjson").map((r) => r.decision);
  const startAsks = (name) => [
    { tool_name: name, input: { subagent_type: "coder", model: "opus", prompt: "x" } },
    { tool_name: name, input: { subagent_type: "writer", model: "opus", prompt: "x" } },
    { tool_name: name, input: { subagent_type: "reader", prompt: "x" } },
    { tool_name: name, input: { subagent_type: "general-purpose", prompt: "x" } },
    { tool_name: name, input: { subagent_type: "Explore", prompt: "x" } },
    { tool_name: name, input: { subagent_type: "sonnet-coder", prompt: "x" } },
    { tool_name: name, input: { prompt: "x" } },
    { tool_name: name, input: { subagent_type: ["coder"], prompt: "x" } },
    { tool_name: name, input: { subagent_type: "Coder", prompt: "x" } },
  ];
  for (const access of ["folder", "files-only", "computer"]) {
    for (const name of ["Agent", "Task"]) {
      it(`code ${access}, ${name}: this turn's helper agents start, the model is stripped, everything else is denied`, async () => {
        const secret = await start({ access });
        await turn(secret, { mode: "code", approval: "each-write", helpers: { coding: "sonnet", writing: "haiku" }, prompt: ask(...startAsks(name)) });
        const d = decisions();
        expect(d).toHaveLength(9);
        expect(d[0]).toEqual({ behavior: "allow", updatedInput: { subagent_type: "coder", prompt: "x" } });
        expect(d[1]).toEqual({ behavior: "allow", updatedInput: { subagent_type: "writer", prompt: "x" } });
        for (const r of d.slice(2)) expect(r).toEqual({ behavior: "deny", message: MSG("coder, writer") });
      });
    }
  }

  it("the model key is dropped from the input that is allowed, whatever it held", async () => {
    const secret = await start();
    await turn(secret, { mode: "code", helpers: { writing: "haiku" }, prompt: ask({ tool_name: "Agent", input: { subagent_type: "writer", model: "opus", description: "d", prompt: "x" } }, { tool_name: "Agent", input: { subagent_type: "writer", model: null, prompt: "x" } }) });
    const d = decisions();
    expect(d[0].updatedInput).toEqual({ subagent_type: "writer", description: "d", prompt: "x" });
    expect(d[1].updatedInput).toEqual({ subagent_type: "writer", prompt: "x" });
    expect(Object.prototype.hasOwnProperty.call(d[0].updatedInput, "model")).toBe(false);
  });

  it("a sandboxed computer turn (session approval): the strip and the name check apply when the CLI asks the bridge to start an agent", async () => {
    const secret = await start({ access: "computer" });
    await turn(secret, { mode: "code", approval: "session", helpers: { writing: "haiku" }, prompt: ask({ tool_name: "Agent", input: { subagent_type: "writer", model: "opus", prompt: "x" } }, { tool_name: "Agent", input: { subagent_type: "general-purpose", prompt: "x" } }) });
    const d = decisions();
    expect(d[0]).toEqual({ behavior: "allow", updatedInput: { subagent_type: "writer", prompt: "x" } });
    expect(d[1]).toEqual({ behavior: "deny", message: MSG("writer") });
  });

  it("another turn's helper name is denied: a coder in a writing-only turn", async () => {
    const secret = await start();
    await turn(secret, { mode: "code", helpers: { writing: "opus" }, prompt: ask({ tool_name: "Agent", input: { subagent_type: "coder", prompt: "x" } }, { tool_name: "Agent", input: { subagent_type: "writer", prompt: "x" } }) });
    const d = decisions();
    expect(d[0]).toEqual({ behavior: "deny", message: MSG("writer") });
    expect(d[1].behavior).toBe("allow");
  });

  it("plan turn: its helper agents start (model stripped); a coder, a built-in type, and every non-web tool are refused", async () => {
    const secret = await start();
    await turn(secret, {
      helpers: { writing: "opus", reading: "haiku" },
      prompt: ask(
        { tool_name: "Agent", input: { subagent_type: "writer", model: "opus", prompt: "x" } },
        { tool_name: "Agent", input: { subagent_type: "reader", model: "opus", prompt: "x" } },
        { tool_name: "Agent", input: { subagent_type: "coder", prompt: "x" } },
        { tool_name: "Agent", input: { subagent_type: "general-purpose", prompt: "x" } },
        { tool_name: "Task", input: { subagent_type: "writer", prompt: "x" } },
        { tool_name: "Bash", input: { command: "ls" } },
        { tool_name: "Write", input: { file_path: "/x", content: "y" } },
        { tool_name: "Read", input: { file_path: "/x" } },
      ),
    });
    const d = decisions();
    expect(d[0]).toEqual({ behavior: "allow", updatedInput: { subagent_type: "writer", prompt: "x" } });
    expect(d[1]).toEqual({ behavior: "allow", updatedInput: { subagent_type: "reader", prompt: "x" } });
    expect(d[2]).toEqual({ behavior: "deny", message: MSG("writer, reader") });
    expect(d[3]).toEqual({ behavior: "deny", message: MSG("writer, reader") });
    expect(d[4].behavior).toBe("allow");
    for (const r of d.slice(5)) expect(r).toEqual({ behavior: "deny", message: "Only web search and reading pages are allowed in this turn." });
  });

  it("a page is still asked about a WebFetch in a plan turn with a reader (the helper's own calls are decided like the main AI's)", async () => {
    const secret = await start({ bridgeOpts: { approvalWaitMs: 300 } });
    const r = await turn(secret, { helpers: { reading: "haiku" }, prompt: ask({ tool_name: "WebFetch", input: { url: "https://a.example/1" } }, { tool_name: "WebSearch", input: { query: "q" } }) });
    expect(r.events.filter((e) => e[0] === "approval_request")).toHaveLength(1);
    expect(decisions()[0]).toEqual({ behavior: "deny", message: "The person did not answer." });
    expect(decisions()[1].behavior).toBe("allow");
  });

  it("plan turn with no helper: the subagent tool is refused like every other non-web tool", async () => {
    const secret = await start();
    await turn(secret, { prompt: ask({ tool_name: "Agent", input: { subagent_type: "writer", prompt: "x" } }) });
    expect(decisions()).toEqual([{ behavior: "deny", message: "Only web search and reading pages are allowed in this turn." }]);
  });

  it("a code turn with no helper does not start the helper agents", async () => {
    const secret = await start();
    await turn(secret, { mode: "code", approval: "each-write", prompt: ask({ tool_name: "Agent", input: { subagent_type: "writer", prompt: "x" } }) });
    expect(decisions()[0].behavior).not.toBe("allow");
  });
});

describe("the reply", () => {
  const HRAN = (obj) => `\nFAKEHELPERSRAN:${JSON.stringify(obj)}`;
  it("helpers is the turn's resolved map, absent when empty", async () => {
    const secret = await start();
    expect((await turn(secret, { helpers: { writing: "opus", reading: "haiku" } })).message.helpers).toEqual({ writing: "opus", reading: "haiku" });
    expect((await turn(secret, { mode: "code", delegateCoding: true })).message.helpers).toEqual({ coding: "sonnet" });
    expect((await turn(secret, { mode: "code", helpers: { coding: "fable", writing: "opus" } })).message.helpers).toEqual({ coding: "fable", writing: "opus" });
    expect(await turn(secret, {})).toMatchObject({ message: expect.not.objectContaining({ helpers: expect.anything() }) });
    expect(await turn(secret, { helpers: {} })).toMatchObject({ message: expect.not.objectContaining({ helpers: expect.anything() }) });
    expect((await turn(secret, { mode: "code" })).message).not.toHaveProperty("helpers");
  });

  it("delegateCoding stays for old pages: true when the turn had a coding helper", async () => {
    const secret = await start();
    expect((await turn(secret, { mode: "code", helpers: { coding: "opus" } })).message.delegateCoding).toBe(true);
    expect((await turn(secret, { mode: "code", delegateCoding: true })).message.delegateCoding).toBe(true);
    expect((await turn(secret, { mode: "code", helpers: { writing: "opus" } })).message.delegateCoding).toBe(false);
    expect((await turn(secret, { mode: "code" })).message.delegateCoding).toBe(false);
    expect((await turn(secret, { helpers: { writing: "opus" } })).message).not.toHaveProperty("delegateCoding");
  });

  it("helpersRan comes from subagent_stats.by_type: only coder, writer, reader, whole numbers of 1 or more", async () => {
    const secret = await start();
    const stats = { spawned: 5, agent_id: "agent-LEAK", by_type: { coder: 2, writer: 1, reader: 3, "general-purpose": 4, Explore: 1, "sonnet-coder": 2, __proto__x: 1 } };
    const r = await turn(secret, { mode: "code", helpers: { coding: "opus", writing: "opus", reading: "opus" }, prompt: `go${HRAN(stats)}` });
    expect(r.message.helpersRan).toEqual({ coder: 2, writer: 1, reader: 3 });
    expect(JSON.stringify({ ...r.message, content: "" })).not.toMatch(/LEAK|general-purpose|Explore|sonnet-coder|spawned/);
    const bad = await turn(secret, { helpers: { writing: "opus" }, prompt: `go${HRAN({ by_type: { coder: 0, writer: 1.5, reader: -1 } })}` });
    expect(bad.message).not.toHaveProperty("helpersRan");
    const mixed = await turn(secret, { helpers: { writing: "opus" }, prompt: `go${HRAN({ by_type: { coder: "2", writer: 2, reader: null } })}` });
    expect(mixed.message.helpersRan).toEqual({ writer: 2 });
    for (const sub of [{ spawned: 1 }, { by_type: [] }, { by_type: "x" }, "x", null]) {
      const r2 = await turn(secret, { helpers: { writing: "opus" }, prompt: `go${HRAN(sub)}` });
      expect(r2.message).not.toHaveProperty("helpersRan");
    }
    expect((await turn(secret, { helpers: { writing: "opus" } })).message).not.toHaveProperty("helpersRan");
  });
});

describe("the hello", () => {
  it("options.helpers lists the models for each job kind; delegateCoding stays", async () => {
    const secret = await start();
    for (const headers of [{ "x-bridge-secret": secret }, {}]) {
      const body = await (await fetch(`${base}/v1/hello`, { headers })).json();
      const all = ["opus", "sonnet", "haiku", "fable"];
      expect(body.options.helpers).toEqual({ coding: all, writing: all, reading: all });
      expect(body.options.delegateCoding).toBe(true);
    }
  });
});

describe("the ask rule and the built-in deny (0.5.9, measured on Claude Code 2.1.337)", () => {
  const ASK = ["Agent", "Task"];
  const DENY = ["Agent", "Task"].flatMap((n) => BUILTIN_AGENT_TYPES.map((t) => `${n}(${t})`));
  const settingsOf = (run) => (after(run.argv, "--settings") === undefined ? undefined : JSON.parse(after(run.argv, "--settings")));
  const KINDS_OF_TURN = [
    { name: "plan", access: "folder", body: {} },
    { name: "code folder", access: "folder", body: { mode: "code" } },
    { name: "code files-only", access: "files-only", body: { mode: "code" } },
    { name: "code computer sandboxed", access: "computer", body: { mode: "code", approval: "session" } },
    { name: "code computer each-write", access: "computer", body: { mode: "code", approval: "each-write" } },
  ];
  for (const tk of KINDS_OF_TURN) {
    it(`${tk.name}: with a helper the settings carry the ask and the built-in deny; without one they are today's, byte for byte`, async () => {
      const secret = await start({ access: tk.access });
      const helpers = tk.name === "plan" ? { writing: "opus" } : { reading: "haiku" };
      await turn(secret, { ...tk.body });
      await turn(secret, { ...tk.body, helpers });
      const [plain, withH] = runs().map(settingsOf);
      const has = withH.permissions;
      for (const r of ASK) expect(has.ask, `${tk.name} ask`).toContain(r);
      for (const r of DENY) expect(has.deny, `${tk.name} deny`).toContain(r);
      expect(DENY).toHaveLength(14);
      if (tk.name === "plan") {
        expect(plain).toBeUndefined();
        expect(withH).toEqual({ permissions: { ask: ASK, deny: DENY } });
      } else {
        // take the helper entries out and what is left is exactly the settings of a turn with no helper
        const stripped = structuredClone(withH);
        stripped.permissions.deny = stripped.permissions.deny.filter((r) => !DENY.includes(r));
        stripped.permissions.ask = (stripped.permissions.ask ?? []).filter((r) => !ASK.includes(r));
        if (stripped.permissions.ask.length === 0) delete stripped.permissions.ask;
        expect(stripped).toEqual(plain);
        expect(plain.permissions.deny.filter((r) => /^(Agent|Task)\(/.test(r))).toEqual([]);
        expect(plain.permissions.ask ?? []).not.toContain("Agent");
        expect(plain.permissions.ask ?? []).not.toContain("Task");
      }
    });
  }

  it("the sandboxed computer turn keeps its asked commands next to the ask rule", async () => {
    const secret = await start({ access: "computer" });
    await turn(secret, { mode: "code", approval: "session", helpers: { writing: "opus" } });
    const ask = settingsOf(runs()[0]).permissions.ask;
    expect(ask).toContain("Bash(sudo)");
    expect(ask).toContain("Agent");
  });

  it("the helper check in decideApproval is reached in all four turn kinds (plan, folder, files-only, computer)", async () => {
    for (const tk of KINDS_OF_TURN.slice(0, 4)) {
      const secret = await start({ access: tk.access });
      await turn(secret, { ...tk.body, helpers: { writing: "haiku" }, prompt: ask({ tool_name: "Agent", input: { subagent_type: "writer", model: "opus", prompt: "x" } }) });
      expect(logRows("askjson").map((r) => r.decision), tk.name).toEqual([{ behavior: "allow", updatedInput: { subagent_type: "writer", prompt: "x" } }]);
      await bridge.close();
      bridge = undefined;
      await removeTestDir(dir);
    }
  });
});
