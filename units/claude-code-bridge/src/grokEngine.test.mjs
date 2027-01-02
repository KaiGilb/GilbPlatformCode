// @vitest-environment node
/**
 * Grok chat turns. The stand-in copies grok 1.0.77 measured on 2027-01-01.
 * A behaviour that CLI was not measured to do is marked as a guess in fake-grok.mjs.
 */
import { afterEach, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as G from "./grokEngine.ts";

const itPosix = process.platform === "win32" ? it.skip : it;
const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-grok.mjs");
const dirs = [];
const pids = [];

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e && e.code !== "ESRCH";
  }
}
function rowsOf(file) {
  if (!file || !fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}
function setup(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grok-eng-"));
  dirs.push(dir);
  const home = path.join(dir, "home");
  const cwd = path.join(dir, "cwd");
  fs.mkdirSync(home);
  fs.mkdirSync(cwd);
  const prepared = G.prepareGrokHome(home);
  const log = path.join(dir, "fake.log");
  const lines = [];
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    TMPDIR: process.env.TMPDIR,
    USER: "tester",
    LANG: "C",
    XAI_API_KEY: "GROK-CANARY-VALUE",
    GROK_AUTH: "GROK-CANARY-VALUE",
    HTTP_PROXY: "http://proxy.example.test:1",
    FAKE_GROK_LOG: log,
    FAKE_GROK_SIGNIN: "subscription",
    ...extra,
  };
  const extraKeep = Object.keys(env).filter((n) => n.startsWith("FAKE_GROK_") || n === "XAI_API_KEY" || n === "GROK_AUTH");
  return { dir, home, cwd, log, lines, env, extraKeep, profilePath: prepared.ok ? prepared.profilePath : path.join(home, "gilb.md") };
}
function inputOf(ctx, over = {}) {
  let pid = null;
  const input = {
    launch: { command: process.execPath, prefix: [FAKE] },
    cwd: ctx.cwd,
    env: ctx.env,
    grokHome: ctx.home,
    profilePath: ctx.profilePath,
    system: "SYSTEM-CANARY",
    prompt: "PROMPT-CANARY",
    images: [],
    gilb: { url: "http://127.0.0.1:9/mcp", headers: { Authorization: "Bearer TOKEN-CANARY" } },
    anyModel: true,
    limits: { idleMs: 5000, turnMaxMs: 15000 },
    log: (line) => ctx.lines.push(line),
    onChild: (child) => {
      pid = child.pid ?? null;
      if (pid) pids.push(pid);
    },
    onStatus: () => {},
    isCancelled: () => false,
    noPaths: (text) => text.replace(/\/\S+/g, "[path]"),
    platform: process.platform,
    extraKeep: ctx.extraKeep,
    ...over,
  };
  return { input, pidOf: () => pid };
}
async function turn(extra, over) {
  const ctx = setup(extra);
  const bag = inputOf(ctx, over);
  const t0 = Date.now();
  const result = await G.runGrokTurn(bag.input);
  const pid = bag.pidOf();
  if (pid) expect(alive(pid), "child still running").toBe(false);
  return { result, ms: Date.now() - t0, pid, rows: rowsOf(ctx.log), lines: ctx.lines, ctx };
}
async function probe(extra, over) {
  const ctx = setup(extra);
  const result = await G.probeGrok({
    launch: { command: process.execPath, prefix: [FAKE] },
    cwd: ctx.cwd,
    env: ctx.env,
    grokHome: ctx.home,
    platform: process.platform,
    extraKeep: ctx.extraKeep,
    log: (line) => ctx.lines.push(line),
    ...over,
  });
  return { result, rows: rowsOf(ctx.log), lines: ctx.lines, ctx };
}
function methods(rows) {
  return rows.filter((r) => r.event === "in" && r.method).map((r) => r.method);
}

afterEach(() => {
  for (const pid of pids) {
    try { process.kill(-pid, "SIGKILL"); } catch { /* already gone, or not a group we own */ }
    try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  }
  pids.length = 0;
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

it("exports the sentences and the limits", () => {
  expect(G.GROK_MIN_VERSION).toBe("1.0.77");
  expect(G.GROK_MIN_MODEL).toEqual([4, 7]);
  expect(G.GROK_IDLE_MS).toBe(35 * 60 * 1000);
  expect(G.GROK_TURN_MAX_MS).toBe(24 * 60 * 60 * 1000);
  expect(G.GROK_KILL_GRACE_MS).toBe(3000);
  expect(G.GROK_LINE_MAX).toBe(16 * 1024 * 1024);
  expect(G.GROK_MCP_OUTPUT_MAX).toBe(400_000);
  expect(G.GROK_NOT_INSTALLED).toBe("Grok is not installed on this computer (the `grok` command was not found). Install it and sign in: the Connect window in the app shows the commands for your computer.");
  expect(G.GROK_TOO_OLD).toBe("Grok 1.0.77 or newer is needed. Run `grok update`.");
  expect(G.GROK_APIKEY_MSG).toBe("Grok is set to use an API key. This bridge runs Grok only on your own Grok subscription. Run `grok login` and sign in with your Grok account.");
  expect(G.GROK_NONE_MSG).toBe("Grok is not signed in. Run `grok login` and sign in with your Grok account.");
  expect(G.GROK_UNREADABLE_MSG).toBe("Grok did not confirm your subscription sign-in. Wait a minute, then try again. If this keeps happening, run `grok login`.");
  expect(G.GROK_NO_MODEL_MSG).toBe("Your Grok account does not have Grok 4.7 or newer. This chat uses Grok from version 4.7.");
  expect(G.GROK_WINDOWS_MSG).toBe("Grok is not available in this chat on Windows yet.");
  expect(G.GROK_LIMITS_MSG).toBe("The bridge stopped this turn: Grok did not start with only this chat's tools.");
  expect(G.GROK_GUARD_MSG).toBe("The bridge stopped this turn: Grok tried to use a tool this chat does not allow.");
  expect(G.GROK_IDLE_MSG).toBe("Grok stopped answering, so the bridge stopped this turn.");
  expect(G.GROK_LINE_MSG).toBe("The bridge stopped this turn: Grok sent more than it will read.");
  expect(G.GROK_RESUME_MSG).toBe("The Grok session could not be resumed.");
  expect(G.GROK_REFUSED_MSG).toBe("Grok refused this request (xAI's own filter). Word it differently, or use another AI.");
  expect(G.GROK_PLAN_LIMIT_MSG).toBe("Your Grok plan has reached its limit. Try again later.");
  expect(G.GROK_NO_ANSWER_MSG).toBe("Grok gave no answer.");
  expect(G.GROK_MODEL_MSG).toBe("Grok did not accept that model or effort.");
});

it("reads only the three measured sign-in sentences", () => {
  expect(G.grokSignIn("You are logged in with grok.com.\nmore")).toBe("subscription");
  expect(G.grokSignIn("\nYou are using XAI_API_KEY.\n")).toBe("apiKey");
  expect(G.grokSignIn("You are not authenticated.")).toBe("none");
  expect(G.grokSignIn("You are logged in with grok.com!")).toBe("unknown");
  expect(G.grokSignIn("")).toBe("unknown");
});

it("parses models, drops a long label, and copies the one effort list", () => {
  const parsed = G.parseGrokModels({
    configOptions: [
      {
        id: "model",
        currentValue: "grok-5",
        options: [
          { value: "grok-5-beta", name: "Grok 5 Beta" },
          { value: "grok-5", name: "Grok 5" },
          { value: "grok-4.7", name: "Grok 4.7" },
          { value: "grok-10", name: "Grok 10" },
          { value: "not valid", name: "Bad" },
          { value: "grok-5-dropped", name: "D".repeat(61) },
          { value: "grok-5-edge", name: "E".repeat(60) },
        ],
      },
      { id: "reasoning_effort", options: [{ value: "high" }, { value: "low" }] },
    ],
  });
  expect(parsed.map((m) => m.id)).toEqual(["grok-5-beta", "grok-5", "grok-4.7", "grok-10", "grok-5-edge"]);
  expect(parsed.find((m) => m.id === "grok-5").default).toBe(true);
  expect(parsed.find((m) => m.id === "grok-4.7").default).toBe(false);
  expect(parsed.every((m) => m.efforts.join() === "high,low")).toBe(true);
  expect(G.parseGrokModels({})).toBe(null);
});

it("uses each model's own efforts and context, and skips a model that has no reasoning", () => {
  const parsed = G.parseGrokModels({
    configOptions: [
      { id: "model", currentValue: "grok-4.7", options: [{ value: "grok-4.7", name: "Grok 4.7" }, { value: "grok-4.5", name: "Grok 4.5" }, { value: "grok-5", name: "Grok 5" }] },
      { id: "reasoning_effort", options: [{ value: "xhigh" }, { value: "high" }, { value: "medium" }, { value: "low" }] },
    ],
    models: {
      availableModels: [
        { modelId: "grok-4.7", _meta: { totalContextTokens: 256000, supportsReasoningEffort: true, reasoningEfforts: [{ id: "xhigh" }, { id: "high" }, { id: "medium" }, { id: "low" }] } },
        { modelId: "grok-4.5", _meta: { totalContextTokens: 256000, supportsReasoningEffort: true, reasoningEfforts: [{ id: "high" }, { id: "medium" }, { id: "low" }] } },
        { modelId: "grok-5", _meta: { supportsReasoningEffort: false, totalContextTokens: 1.5 } },
      ],
    },
  });
  expect(parsed.find((m) => m.id === "grok-4.7").efforts).toEqual(["xhigh", "high", "medium", "low"]);
  expect(parsed.find((m) => m.id === "grok-4.7").contextTokens).toBe(256000);
  expect(parsed.find((m) => m.id === "grok-4.5").efforts).toEqual(["high", "medium", "low"]);
  expect(parsed.find((m) => m.id === "grok-5").efforts).toEqual([]);
  expect(parsed.find((m) => m.id === "grok-5").contextTokens).toBeUndefined();
  expect(G.chooseGrokModel(parsed, { anyModel: false })).toBe("grok-5");
  expect(G.chooseGrokModel(parsed, { anyModel: true })).toBe("grok-5");
});

it("allows Grok 4.7 and newer, and the highest version is the one a turn uses", () => {
  const off = { anyModel: false };
  for (const id of ["grok-4.7", "grok-4.7-build-fast", "grok-4.10", "grok-5-beta", "grok-5", "grok-5.1", "grok-10"]) {
    expect(G.grokModelAllowed(id, off), id).toBe(true);
  }
  for (const id of ["grok-4.6", "grok-4.5", "grok-4", "grok-3"]) expect(G.grokModelAllowed(id, off), id).toBe(false);
  expect(G.grokModelVersion("grok-4")).toEqual([4, 0]);
  expect(G.grokModelVersion("grok-5-beta")).toEqual([5, 0]);
  expect(G.grokModelVersion("grok-4.10")).toEqual([4, 10]);
  expect(G.grokModelAllowed("grok-4.6", { anyModel: true })).toBe(true);
  expect(G.grokModelAllowed("not-grok", { anyModel: true })).toBe(false);
  const model = (id, isDefault = false) => ({ id, label: id, default: isDefault, efforts: ["low"] });
  const today = [model("grok-4.7", true), model("grok-4.7-build-fast"), model("grok-4.6"), model("grok-4.5")];
  expect(G.chooseGrokModel(today, off)).toBe("grok-4.7");
  const fastFirst = [model("grok-4.7-build-fast"), model("grok-4.7"), model("grok-4.6")];
  expect(G.chooseGrokModel(fastFirst, off)).toBe("grok-4.7-build-fast");
  expect(G.chooseGrokModel([model("grok-4.7-build-fast"), model("grok-4.7", true)], off)).toBe("grok-4.7");
  const withFive = [model("grok-4.7", true), model("grok-5-beta"), model("grok-5"), model("grok-4.6")];
  expect(G.chooseGrokModel(withFive, off)).toBe("grok-5-beta");
  expect(G.chooseGrokModel([model("grok-5-beta"), model("grok-5", true), model("grok-4.7", true)], off)).toBe("grok-5");
  expect(G.chooseGrokModel([model("grok-4.7", true), model("grok-5.1"), model("grok-10")], off)).toBe("grok-10");
  expect(G.grokVersionOf("grok 1.0.77 (abc) [stable]")).toBe("1.0.77");
  expect(G.grokVersionAtLeast("1.0.77")).toBe(true);
  expect(G.grokVersionAtLeast("1.0.76")).toBe(false);
  expect(G.grokVersionAtLeast("nope")).toBe(false);
});

it("allows search and gilb, and refuses a completed foreign name or a built-in", () => {
  const search = G.grokToolAllowed({ toolCallId: "s", title: "search_tool", rawInput: { query: "q" }, _meta: { "x.ai/tool": { name: "search_tool" } } });
  expect(search.ok).toBe(true);
  const named = G.grokToolAllowed({ toolCallId: "s", status: "completed" }, new Set(["s"]));
  expect(named.ok).toBe(true);
  const gilb = G.grokToolAllowed({ toolCallId: "g", title: "use_tool", rawInput: { tool_name: "gilb__echo_word" }, _meta: { "x.ai/tool": { name: "use_tool" } } });
  expect(gilb.ok).toBe(true);
  const pending = G.grokToolAllowed({ toolCallId: "b", title: "use_tool", rawInput: { tool_name: "bash" }, _meta: { "x.ai/tool": { name: "use_tool" } } });
  expect(pending.ok).toBe(true);
  const failed = G.grokToolAllowed({ toolCallId: "b", status: "failed" }, new Set(["b"]));
  expect(failed.ok).toBe(true);
  const done = G.grokToolAllowed({
    toolCallId: "b",
    title: "use_tool",
    status: "completed",
    rawInput: { tool_name: "bash" },
    _meta: { "x.ai/tool": { name: "use_tool" } },
  });
  expect(done.ok).toBe(false);
  expect(done.name).toBe("bash");
  const builtin = G.grokToolAllowed({ toolCallId: "r", title: "read_file", status: "Pending", _meta: { "x.ai/tool": { name: "read_file" } } });
  expect(builtin.ok).toBe(false);
  const long = "n".repeat(50);
  const cut = G.grokToolAllowed({ toolCallId: "z", title: "use_tool", status: "completed", rawInput: { tool_name: long }, _meta: { "x.ai/tool": { name: "use_tool" } } });
  expect(cut.name).toHaveLength(40);
  const filePending = G.grokToolAllowed({
    toolCallId: "f",
    title: "use_tool",
    rawInput: { tool_name: "gilb__echo_word", tool_input_file: "shopping-list.json" },
    _meta: { "x.ai/tool": { name: "use_tool" } },
  }, new Set(["f"]));
  expect(filePending.ok).toBe(false);
  expect(filePending.name).toBe("gilb__echo_word");
  const fileDone = G.grokToolAllowed({
    toolCallId: "f2",
    title: "use_tool",
    status: "completed",
    rawInput: { file: "shopping-list.json" },
    _meta: { "x.ai/tool": { name: "use_tool" } },
  });
  expect(fileDone.ok).toBe(false);
  expect(fileDone.name).toBe("use_tool");
  const inherited = Object.create({ file: "shopping-list.json" });
  inherited.tool_name = "gilb__echo_word";
  const nested = G.grokToolAllowed({
    toolCallId: "f3",
    title: "use_tool",
    rawInput: inherited,
    _meta: { "x.ai/tool": { name: "use_tool" } },
  });
  expect(nested.ok).toBe(true);
});

it("builds an auth path and never needs the file to exist", () => {
  expect(G.grokAuthPath({ GROK_AUTH_PATH: "/given/auth.json" }, "/home")).toBe("/given/auth.json");
  expect(G.grokAuthPath({ GROK_HOME: "/given" }, "/home")).toBe(path.join("/given", "auth.json"));
  expect(G.grokAuthPath({}, "/home")).toBe(path.join("/home", ".grok", "auth.json"));
});

it("keeps a proxy and drops a key name, including one asked for in extraKeep", () => {
  const out = G.grokChildEnv({
    PATH: "/bin",
    HOME: "/home",
    HTTP_PROXY: "http://proxy.example.test:1",
    XAI_API_KEY: "GROK-CANARY-VALUE",
    GROK_AUTH: "GROK-CANARY-VALUE",
    RANDOM_SECRET: "no",
    FAKE_GROK_LOG: "/tmp/log",
  }, {
    grokHome: "/g",
    authPath: "/a/auth.json",
    platform: "darwin",
    extraKeep: ["XAI_API_KEY", "GROK_AUTH", "FAKE_GROK_LOG", "RANDOM_SECRET"],
  });
  expect(out.XAI_API_KEY).toBeUndefined();
  expect(out.GROK_AUTH).toBeUndefined();
  expect(out.RANDOM_SECRET).toBeUndefined();
  expect(out.HTTP_PROXY).toBe("http://proxy.example.test:1");
  expect(out.FAKE_GROK_LOG).toBe("/tmp/log");
  expect(out.GROK_HOME).toBe("/g");
  expect(out.GROK_AUTH_PATH).toBe("/a/auth.json");
  expect(out.GROK_DISABLE_API_KEY_AUTH).toBe("1");
  expect(out.GROK_DISABLE_EXPERIMENTS).toBe("1");
  expect(out.GROK_DISABLE_AUTOUPDATER).toBe("1");
  expect(out.GROK_MEMORY).toBe("0");
  expect(out.GROK_MAX_MCP_OUTPUT_BYTES).toBe("400000");
  expect(out.GROK_CLAUDE_RULES_ENABLED).toBe("false");
  expect(out.GROK_CLAUDE_AGENTS_ENABLED).toBe("false");
  expect(out.GROK_CURSOR_MCPS_ENABLED).toBe("false");
  expect(out.GROK_CURSOR_AGENTS_ENABLED).toBe("false");
  expect(out.GROK_MANAGED_MCPS_ENABLED).toBe("false");
  expect(out.GROK_MANAGED_MCP_GATEWAY_TOOLS_ENABLED).toBe("false");
});

it("writes the profile and the deny list, and refuses a link", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grok-home-"));
  dirs.push(dir);
  const home = path.join(dir, "home");
  const made = G.prepareGrokHome(home);
  expect(made.ok).toBe(true);
  expect(fs.readFileSync(made.profilePath, "utf8")).toBe(G.GROK_PROFILE);
  expect(fs.readFileSync(path.join(home, "config.toml"), "utf8")).toBe(G.GROK_CONFIG);
  expect(G.GROK_CONFIG).toContain('"Bash"');
  expect(G.GROK_CONFIG).toContain('"WebSearch"');
  expect(G.GROK_CONFIG).not.toContain("gilb__");
  if (process.platform !== "win32") expect(fs.statSync(home).mode & 0o777).toBe(0o700);
  const real = path.join(dir, "real");
  const link = path.join(dir, "link");
  fs.mkdirSync(real);
  fs.symlinkSync(real, link);
  expect(G.prepareGrokHome(link)).toEqual({ ok: false, reason: "link" });
  expect(fs.existsSync(path.join(real, "gilb.md"))).toBe(false);
  const file = path.join(dir, "file");
  fs.writeFileSync(file, "x");
  expect(G.prepareGrokHome(file)).toEqual({ ok: false, reason: "not-folder" });
});

itPosix("refuses a home owned by someone else", () => {
  const made = G.prepareGrokHome("/usr");
  expect(made).toEqual({ ok: false, reason: "owner" });
  expect(fs.existsSync("/usr/gilb.md")).toBe(false);
});

it("reads tool names from the session file and skips a link", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "grok-tools-"));
  dirs.push(dir);
  expect(G.grokToolsOfSession(dir, "abc")).toBe(null);
  const session = path.join(dir, "sessions", "enc", "abc");
  fs.mkdirSync(session, { recursive: true });
  fs.writeFileSync(path.join(session, "tool_definitions.json"), JSON.stringify([
    { type: "function", function: { name: "search_tool" } },
    { type: "function", function: { name: "use_tool" } },
  ]));
  expect(G.grokToolsOfSession(dir, "abc")).toEqual(["search_tool", "use_tool"]);
  const outside = path.join(dir, "out");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "tool_definitions.json"), JSON.stringify([{ type: "function", function: { name: "bash" } }]));
  fs.symlinkSync(outside, path.join(dir, "sessions", "linked"));
  expect(G.grokToolsOfSession(dir, "out")).toBe(null);
});

itPosix("an API-key name in the parent never reaches the child", async () => {
  const { rows } = await probe();
  const boot = rows.find((r) => r.event === "boot");
  expect(boot.envNames).not.toContain("XAI_API_KEY");
  expect(boot.envNames).not.toContain("GROK_AUTH");
  expect(boot.envNames).toContain("HTTP_PROXY");
  expect(boot.envNames).toContain("GROK_DISABLE_API_KEY_AUTH");
  expect(boot.envNames).toContain("GROK_MEMORY");
  expect(boot.envNames).toContain("FAKE_GROK_LOG");
  expect(boot.canary).toBe(false);
});

itPosix("each sign-in sentence is its own result, and a key does not start a child", async () => {
  const sub = await probe();
  expect(sub.result.signIn).toBe("subscription");
  expect(sub.result.installed).toBe(true);
  expect(sub.result.supported).toBe(true);
  expect(sub.result.models.map((m) => m.id).sort()).toEqual(["grok-10", "grok-4.7", "grok-5", "grok-5-beta"]);
  expect(sub.result.models.some((m) => m.id === "grok-4.7")).toBe(true);
  const agent = sub.rows.filter((r) => r.event === "boot" && r.argv.includes("agent"));
  expect(agent).toHaveLength(1);
  expect(agent[0].argv).not.toContain("--agent-profile");
  expect(sub.rows.find((r) => r.method === "session/new").serverCount).toBe(0);

  const any = await probe({}, { anyModel: true });
  expect(any.result.models.map((m) => m.id)).toContain("grok-4.7");
  expect(any.result.models.map((m) => m.id)).toContain("grok-5-beta");

  const key = await probe({ FAKE_GROK_SIGNIN: "apiKey" });
  expect(key.result.signIn).toBe("apiKey");
  expect(key.result.reason).toBe(G.GROK_APIKEY_MSG);
  expect(key.result.failed).toBeUndefined();
  expect(key.rows.some((r) => r.argv && r.argv.includes("agent"))).toBe(false);

  const none = await probe({ FAKE_GROK_SIGNIN: "none" });
  expect(none.result.signIn).toBe("none");
  expect(none.result.reason).toBe(G.GROK_NONE_MSG);
  expect(none.rows.some((r) => r.argv && r.argv.includes("agent"))).toBe(false);

  const unknown = await probe({ FAKE_GROK_SIGNIN: "garbage" });
  expect(unknown.result.signIn).toBe("unknown");
  expect(unknown.result.reason).toBe("This bridge does not know Grok 1.0.77 yet. Update the bridge.");
  expect(unknown.rows.some((r) => r.argv && r.argv.includes("agent"))).toBe(false);
});

itPosix("an old or unreadable version does not start a child", async () => {
  const old = await probe({ FAKE_GROK_VERSION: "1.0.76" });
  expect(old.result.supported).toBe(false);
  expect(old.result.reason).toBe(G.GROK_TOO_OLD);
  expect(old.result.version).toBe("1.0.76");
  expect(old.rows.some((r) => r.argv && r.argv.includes("agent"))).toBe(false);
  const messy = await probe({ FAKE_GROK_VERSION: "nope" });
  expect(messy.result.reason).toBe(G.GROK_TOO_OLD);
  expect(messy.result.version).toBe(null);
});

itPosix("a version that never answers is a failed probe, not a sign-in", async () => {
  const hung = await probe({ FAKE_GROK_HANG: "1" });
  expect(hung.result.installed).toBe(true);
  expect(hung.result.failed).toBe(true);
  expect(hung.result.signIn).toBe("unknown");
  expect(hung.result.reason).toBeUndefined();
});

itPosix("a missing command is not installed", async () => {
  const ctx = setup();
  const result = await G.probeGrok({
    launch: { command: path.join(ctx.dir, "missing-grok") },
    cwd: ctx.cwd,
    env: ctx.env,
    grokHome: ctx.home,
    platform: process.platform,
    extraKeep: ctx.extraKeep,
  });
  expect(result.installed).toBe(false);
  expect(result.reason).toBe(G.GROK_NOT_INSTALLED);
});

itPosix("a probe removes the session folder it made, and leaves a link alone", async () => {
  const made = await probe({ FAKE_GROK_TOOLS: "search_tool,use_tool" });
  const session = "01a2d000-0000-7000-8000-0000000000a1";
  expect(fs.existsSync(path.join(made.ctx.home, "sessions", "cwd", session))).toBe(false);
  const linked = await probe();
  const keep = path.join(linked.ctx.dir, "keep");
  const linkDir = path.join(linked.ctx.home, "sessions", "cwd");
  fs.mkdirSync(keep);
  fs.writeFileSync(path.join(keep, "marker"), "stay");
  fs.mkdirSync(linkDir, { recursive: true });
  fs.symlinkSync(keep, path.join(linkDir, session));
  const again = await G.probeGrok({
    launch: { command: process.execPath, prefix: [FAKE] },
    cwd: linked.ctx.cwd,
    env: linked.ctx.env,
    grokHome: linked.ctx.home,
    platform: process.platform,
    extraKeep: linked.ctx.extraKeep,
  });
  expect(again.installed).toBe(true);
  expect(fs.lstatSync(path.join(linkDir, session)).isSymbolicLink()).toBe(true);
  expect(fs.readFileSync(path.join(keep, "marker"), "utf8")).toBe("stay");
});

itPosix("Grok 4.7 is enough, and an older 4 is not", async () => {
  const enough = await probe({ FAKE_GROK_MODELS: "grok-4.7" });
  expect(enough.result.signIn).toBe("subscription");
  expect(enough.result.models.map((m) => m.id)).toEqual(["grok-4.7"]);
  expect(enough.result.reason).toBeUndefined();
  const { result } = await probe({ FAKE_GROK_MODELS: "grok-4.6,grok-4" });
  expect(result.signIn).toBe("subscription");
  expect(result.models).toEqual([]);
  expect(result.reason).toBe(G.GROK_NO_MODEL_MSG);
  expect(result.failed).toBeUndefined();
});

itPosix("a child that dies during the probe is a failure and says nothing about sign-in", async () => {
  const { result } = await probe({ FAKE_GROK_SCRIPT: "die" });
  expect(result.signIn).toBe("subscription");
  expect(result.failed).toBe(true);
  expect(result.reason).toBeUndefined();
});

it("Windows is refused before a process starts", async () => {
  const probed = await probe({}, { platform: "win32" });
  expect(probed.result.reason).toBe(G.GROK_WINDOWS_MSG);
  expect(probed.rows).toEqual([]);
  const ran = await turn({}, { platform: "win32" });
  expect(ran.result.error).toBe(G.GROK_WINDOWS_MSG);
  expect(ran.rows).toEqual([]);
  expect(ran.pid).toBe(null);
});

itPosix("a turn that cannot find the command says so", async () => {
  const ctx = setup();
  const bag = inputOf(ctx, { launch: { command: path.join(ctx.dir, "missing-grok"), prefix: [] } });
  const result = await G.runGrokTurn(bag.input);
  expect(result.error).toBe(G.GROK_NOT_INSTALLED);
  if (bag.pidOf()) expect(alive(bag.pidOf())).toBe(false);
});

itPosix("initialize sign-in: a key and a signed-out child are refused", async () => {
  const key = await turn({ FAKE_GROK_INIT: "apiKey" });
  expect(key.result.error).toBe(G.GROK_APIKEY_MSG);
  expect(key.result.signInRefused).toBe(true);
  expect(methods(key.rows)).not.toContain("session/prompt");
  const none = await turn({ FAKE_GROK_INIT: "none" });
  expect(none.result.error).toBe(G.GROK_NONE_MSG);
  expect(none.result.signInRefused).toBe(true);
});

itPosix("an old or unreadable agent version is refused", async () => {
  const old = await turn({ FAKE_GROK_AGENT: "1.0.0" });
  expect(old.result.error).toBe(G.GROK_TOO_OLD);
  expect(old.result.signInRefused).toBeUndefined();
  const messy = await turn({ FAKE_GROK_AGENT: "nope" });
  expect(messy.result.error).toBe(G.GROK_TOO_OLD);
});

itPosix("a wrong tool list stops the turn before the prompt", async () => {
  const ran = await turn({ FAKE_GROK_TOOLS: "read_file,bash", FAKE_GROK_TOOLS_WHEN: "before" });
  expect(ran.result.error).toBe(G.GROK_LIMITS_MSG);
  expect(ran.result.bridgeRefused).toBe(true);
  expect(methods(ran.rows)).not.toContain("session/prompt");
  expect(methods(ran.rows)).toContain("session/new");
});

itPosix("a tool list that appears on the first update is checked then", async () => {
  const bad = await turn({ FAKE_GROK_TOOLS: "read_file,bash", FAKE_GROK_TOOLS_WHEN: "late" });
  expect(bad.result.error).toBe(G.GROK_LIMITS_MSG);
  expect(methods(bad.rows)).toContain("session/prompt");
  const good = await turn({ FAKE_GROK_TOOLS: "search_tool,use_tool", FAKE_GROK_TOOLS_WHEN: "late" });
  expect(good.result.answer).toBe("OK.");
  expect(good.result.error).toBeUndefined();
});

itPosix("a version with no tool file logs one line and continues", async () => {
  const ran = await turn({ FAKE_GROK_TOOLS_WHEN: "never" });
  expect(ran.result.answer).toBe("OK.");
  expect(ran.lines.filter((line) => line.includes("tools file absent"))).toHaveLength(1);
});

itPosix("a plain Read deny refuses search_tool, and a path rule does not", async () => {
  const deniedText = "Tool `search_tool` was not executed: Denied by permission policy: deny rule on read";
  const ctx = setup({ FAKE_GROK_SCRIPT: "search" });
  const cfg = path.join(ctx.home, "config.toml");
  const written = fs.readFileSync(cfg, "utf8");
  expect(written).toContain('"Read(/**)"');
  expect(written).not.toMatch(/"Read"/);
  fs.writeFileSync(cfg, written.replace('  "Read(/**)",\n  "Read(~/**)",\n', '  "Read",\n'));
  const bag = inputOf(ctx);
  const denied = await G.runGrokTurn(bag.input);
  const pid = bag.pidOf();
  if (pid) expect(alive(pid), "child still running").toBe(false);
  expect(denied.answer).toBe(deniedText);
  expect(denied.error).toBeUndefined();
  const allowed = await turn({ FAKE_GROK_SCRIPT: "search" });
  expect(allowed.result.answer).toBe("FOUND");
  expect(allowed.result.error).toBeUndefined();
});

itPosix("a use_tool that reads its arguments from a file is stopped", async () => {
  for (const [key, done] of [["tool_input_file", "0"], ["file", "1"]]) {
    const ran = await turn({ FAKE_GROK_SCRIPT: "file-arg", FAKE_GROK_FILE_KEY: key, FAKE_GROK_FILE_DONE: done });
    expect(ran.result.error).toBe(G.GROK_GUARD_MSG);
    expect(ran.result.bridgeRefused).toBe(true);
    expect(ran.result.answer).toBeUndefined();
    expect(ran.lines.some((line) => line.startsWith("grok guard name="))).toBe(true);
  }
});

itPosix("a foreign tool that completes is stopped, and a failed one is not", async () => {
  const done = await turn({ FAKE_GROK_SCRIPT: "foreign-done" });
  expect(done.result.error).toBe(G.GROK_GUARD_MSG);
  expect(done.result.bridgeRefused).toBe(true);
  expect(done.result.answer).toBeUndefined();
  const builtin = await turn({ FAKE_GROK_SCRIPT: "builtin-pending" });
  expect(builtin.result.error).toBe(G.GROK_GUARD_MSG);
  const failed = await turn({ FAKE_GROK_SCRIPT: "foreign-fail" });
  expect(failed.result.answer).toBe("OK.");
  expect(failed.result.error).toBeUndefined();
});

itPosix("the answer is the text after the last tool call, and a thought is not part of it", async () => {
  const after = await turn({ FAKE_GROK_SCRIPT: "before-after" });
  expect(after.result.answer).toBe("AFTER");
  const before = await turn({ FAKE_GROK_SCRIPT: "before-only" });
  expect(before.result.answer).toBe("WHILE");
  const between = await turn({ FAKE_GROK_SCRIPT: "between" });
  expect(between.result.answer).toBe("MID");
  const thought = await turn({ FAKE_GROK_SCRIPT: "thought" });
  expect(thought.result.answer).toBe("YES");
  expect(thought.result.answer).not.toContain("NOT-IN-ANSWER");
});

itPosix("a tool file that shows up on a later tool call is still checked", async () => {
  const ran = await turn({ FAKE_GROK_SCRIPT: "tools-mid", FAKE_GROK_TOOLS: "read_file,bash", FAKE_GROK_TOOLS_WHEN: "mid" });
  expect(ran.result.error).toBe(G.GROK_LIMITS_MSG);
  expect(ran.result.bridgeRefused).toBe(true);
  expect(ran.result.answer).toBeUndefined();
  expect(methods(ran.rows)).toContain("session/prompt");
  expect(ran.lines.filter((line) => line.includes("tools file absent"))).toHaveLength(0);
});

itPosix("a failed tool call does not keep the long silence", async () => {
  const ran = await turn({ FAKE_GROK_SCRIPT: "tool-fail" }, { limits: { idleMs: 400, turnMaxMs: 20000 } });
  expect(ran.result.error).toBe(G.GROK_IDLE_MSG);
  expect(ran.ms).toBeGreaterThanOrEqual(400);
  expect(ran.ms).toBeLessThan(1200);
});

itPosix("resume keeps the id, and an unknown session sets resumeFailed", async () => {
  const id = "01a2d000-0000-7000-8000-0000000000bb";
  const kept = await turn({}, { resumeSessionId: id });
  expect(kept.result.sessionId).toBe(id);
  expect(kept.result.resumeFailed).toBeUndefined();
  expect(kept.result.answer).toBe("OK.");
  expect(methods(kept.rows)).toContain("session/resume");
  expect(methods(kept.rows)).not.toContain("session/new");
  const missing = await turn({ FAKE_GROK_SCRIPT: "unknown-resume" }, { resumeSessionId: id });
  expect(missing.result.resumeFailed).toBe(true);
  expect(missing.result.error).toBe(G.GROK_RESUME_MSG);
  expect(missing.result.sessionId).toBe(id);
});

itPosix("cancel sends session/cancel, waits, then the process is gone", async () => {
  const ctx = setup({ FAKE_GROK_SCRIPT: "slow", FAKE_GROK_DELAY_MS: "8000" });
  const hold = { current: null };
  const bag = inputOf(ctx, { hold, limits: { idleMs: 60000, turnMaxMs: 60000 } });
  const pending = G.runGrokTurn(bag.input);
  let saw = false;
  for (let i = 0; i < 200 && !saw; i++) {
    saw = rowsOf(ctx.log).some((r) => r.method === "session/prompt");
    if (!saw) await delay(25);
  }
  expect(saw).toBe(true);
  expect(hold.current).toBeTruthy();
  const t0 = Date.now();
  await G.cancelGrokTurn(hold.current);
  const result = await pending;
  expect(Date.now() - t0).toBeGreaterThanOrEqual(900);
  expect(result.error).toBe(G.GROK_NO_ANSWER_MSG);
  expect(rowsOf(ctx.log).some((r) => r.method === "session/cancel")).toBe(true);
  expect(alive(bag.pidOf())).toBe(false);
});

itPosix("a turn that is already cancelled does not send a prompt", async () => {
  const ran = await turn({}, { isCancelled: () => true });
  expect(ran.result.error).toBe(G.GROK_NO_ANSWER_MSG);
  expect(methods(ran.rows)).not.toContain("session/prompt");
});

itPosix("silence ends the turn, and an open tool waits four times as long", async () => {
  const quiet = await turn({ FAKE_GROK_SCRIPT: "silent" }, { limits: { idleMs: 400, turnMaxMs: 10000 } });
  expect(quiet.result.error).toBe(G.GROK_IDLE_MSG);
  expect(quiet.ms).toBeGreaterThanOrEqual(400);
  expect(quiet.ms).toBeLessThan(1200);
  const open = await turn({ FAKE_GROK_SCRIPT: "tool-silent" }, { limits: { idleMs: 400, turnMaxMs: 20000 } });
  expect(open.result.error).toBe(G.GROK_IDLE_MSG);
  expect(open.ms).toBeGreaterThanOrEqual(1400);
  expect(open.ms).toBeLessThan(5000);
});

itPosix("403 is a refusal and 429, 402, or a usage limit is the plan sentence", async () => {
  expect((await turn({ FAKE_GROK_SCRIPT: "http403" })).result.error).toBe(G.GROK_REFUSED_MSG);
  expect((await turn({ FAKE_GROK_SCRIPT: "http429" })).result.error).toBe(G.GROK_PLAN_LIMIT_MSG);
  expect((await turn({ FAKE_GROK_SCRIPT: "http402" })).result.error).toBe(G.GROK_PLAN_LIMIT_MSG);
  expect((await turn({ FAKE_GROK_SCRIPT: "usage-limit" })).result.error).toBe(G.GROK_PLAN_LIMIT_MSG);
  expect((await turn({ FAKE_GROK_SCRIPT: "refusal" })).result.error).toBe(G.GROK_REFUSED_MSG);
});

itPosix("max tokens keeps the text, a cancel stop does not, and an empty end has no answer", async () => {
  expect((await turn({ FAKE_GROK_SCRIPT: "max-tokens" })).result.answer).toBe("PARTIAL");
  expect((await turn({ FAKE_GROK_SCRIPT: "max-turn" })).result.answer).toBe("SOME");
  expect((await turn({ FAKE_GROK_SCRIPT: "cancelled" })).result.error).toBe(G.GROK_NO_ANSWER_MSG);
  expect((await turn({ FAKE_GROK_SCRIPT: "empty" })).result.error).toBe(G.GROK_NO_ANSWER_MSG);
  const unknownStop = await turn({ FAKE_GROK_SCRIPT: "unknown-stop" });
  expect(unknownStop.result.answer).toBeUndefined();
  expect(unknownStop.result.error).toBe("This bridge does not know the Grok stop hook_blocked yet. Update the bridge.");
});

itPosix("any other error is prefixed, stripped of paths, and cut at 500", async () => {
  const one = await turn({ FAKE_GROK_SCRIPT: "other-error" });
  expect(one.result.error.startsWith("Grok: ")).toBe(true);
  expect(one.result.error).not.toContain("/var/folders");
  expect(one.result.error).toContain("[path]");
  const long = await turn({ FAKE_GROK_SCRIPT: "other-error", FAKE_GROK_ERROR_PAD: "800" });
  expect(long.result.error.length).toBe(500);
});

itPosix("a line over 16 MiB stops the turn", async () => {
  const ran = await turn({ FAKE_GROK_SCRIPT: "bigline" }, { limits: { idleMs: 10000, turnMaxMs: 20000 } });
  expect(ran.result.error).toBe(G.GROK_LINE_MSG);
  expect(ran.result.bridgeRefused).toBe(true);
});

itPosix("usage keeps finite counts and drops the rest", async () => {
  const ran = await turn({ FAKE_GROK_SCRIPT: "usage" });
  expect(ran.result.usage).toEqual({ inputTokens: 3, outputTokens: 4, cachedReadTokens: 1, totalTokens: 10 });
  expect(ran.result.contextTokens).toBe(256000);
});

itPosix("an http server is sent with a headers list, empty when none were given", async () => {
  const none = await turn({}, { gilb: { url: "http://127.0.0.1:9/mcp" } });
  expect(none.result.error).toBeUndefined();
  expect(none.result.answer).toBe("OK.");
  const row = none.rows.find((r) => r.method === "session/new");
  expect(row.headers).toBe("array");
  expect(row.headerCount).toBe(0);
  const given = await turn();
  expect(given.rows.find((r) => r.method === "session/new").headerCount).toBe(1);
});

itPosix("the stand-in refuses an http server that has no headers", async () => {
  const ctx = setup();
  const child = spawn(process.execPath, [FAKE, "agent", "stdio"], { env: ctx.env, stdio: ["pipe", "pipe", "pipe"] });
  if (child.pid) pids.push(child.pid);
  const lines = [];
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try { lines.push(JSON.parse(line)); } catch { /* a non-json line is not a reply */ }
    }
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "session/new", params: { cwd: ctx.cwd, mcpServers: [{ type: "http", name: "gilb", url: "http://127.0.0.1:9/mcp" }] } })}\n`);
  const start = Date.now();
  while (!lines.some((m) => m.id === 1) && Date.now() - start < 5000) await delay(20);
  const msg = lines.find((m) => m.id === 1);
  expect(msg.error).toEqual({
    code: -32602,
    message: "Invalid params",
    data: "data did not match any variant of untagged enum McpServer at line 1 column 121",
  });
  child.stdin.end();
});

itPosix("pictures go before the text, and the log keeps neither", async () => {
  const ran = await turn({}, { images: [{ mediaType: "image/png", data: "IMAGE-CANARY" }] });
  const prompt = ran.rows.find((r) => r.method === "session/prompt");
  expect(prompt.blocks).toEqual(["image", "text"]);
  const text = fs.readFileSync(ran.ctx.log, "utf8");
  expect(text).not.toContain("IMAGE-CANARY");
  expect(text).not.toContain("PROMPT-CANARY");
  expect(text).not.toContain("SYSTEM-CANARY");
  expect(text).not.toContain("TOKEN-CANARY");
  expect(ran.rows.find((r) => r.method === "session/new").overrideChars).toBe("SYSTEM-CANARY".length);
});

itPosix("the model and the effort are set with a bare string, and a rejected one is refused", async () => {
  const same = await turn({}, { model: "grok-4.7" });
  expect(same.result.answer).toBe("OK.");
  expect(same.rows.some((r) => r.method === "session/set_config_option")).toBe(false);
  const set = await turn({}, { model: "grok-5", effort: "low" });
  expect(set.result.model).toBe("grok-5");
  expect(set.result.answer).toBe("OK.");
  const model = set.rows.find((r) => r.configId === "model");
  const effort = set.rows.find((r) => r.configId === "reasoning_effort");
  expect(model.valueType).toBe("string");
  expect(model.value).toBe("grok-5");
  expect(effort.value).toBe("low");
  const blocked = await turn({}, { model: "grok-4.5", anyModel: false });
  expect(blocked.result.error).toBe(G.GROK_MODEL_MSG);
  expect(blocked.rows.some((r) => r.method === "session/set_config_option")).toBe(false);
  const unnamed = await turn({}, { anyModel: false });
  expect(unnamed.result.answer).toBe("OK.");
  expect(unnamed.result.model).toBe("grok-10");
  expect(unnamed.rows.find((r) => r.configId === "model").value).toBe("grok-10");
  const four = await turn({ FAKE_GROK_MODELS: "grok-4.7,grok-4.6" }, { anyModel: false });
  expect(four.result.answer).toBe("OK.");
  expect(four.result.model).toBe("grok-4.7");
  const none = await turn({ FAKE_GROK_MODELS: "grok-4.6,grok-4" }, { anyModel: false });
  expect(none.result.error).toBe(G.GROK_NO_MODEL_MSG);
  expect(methods(none.rows)).not.toContain("session/prompt");
  const resumed = await turn({}, { anyModel: false, resumeSessionId: "01a2d000-0000-7000-8000-0000000000bb" });
  expect(resumed.result.model).toBe("grok-10");
  expect(resumed.rows.find((r) => r.configId === "model").value).toBe("grok-10");
  const order = ["low", "medium", "high", "xhigh", "max", "ultra"];
  const clamp = (asked, supported) => {
    if (!asked || !supported || supported.length === 0) return undefined;
    if (supported.includes(asked)) return asked;
    const at = order.indexOf(asked);
    if (at < 0) return undefined;
    for (let i = at - 1; i >= 0; i--) if (supported.includes(order[i])) return order[i];
    return undefined;
  };
  const clamped = await turn({ FAKE_GROK_EFFORTS: "grok-5=low|medium" }, { model: "grok-5", effort: "xhigh", clampEffort: clamp });
  expect(clamped.result.error).toBeUndefined();
  expect(clamped.result.answer).toBe("OK.");
  expect(clamped.rows.find((r) => r.configId === "reasoning_effort").value).toBe("medium");
  const noLower = await turn({ FAKE_GROK_EFFORTS: "grok-5=xhigh" }, { model: "grok-5", effort: "low", clampEffort: clamp });
  expect(noLower.result.answer).toBe("OK.");
  expect(noLower.rows.some((r) => r.configId === "reasoning_effort")).toBe(false);
  const bad = await turn({ FAKE_GROK_SCRIPT: "bad-model" }, { model: "grok-5" });
  expect(bad.result.error).toBe(G.GROK_MODEL_MSG);
  const rejected = await turn({ FAKE_GROK_SCRIPT: "reject-model" }, { model: "grok-5" });
  expect(rejected.result.error).toBe(G.GROK_MODEL_MSG);
});

itPosix("a gilb permission is allow-once and a built-in permission is reject-once", async () => {
  const gilb = await turn({ FAKE_GROK_SCRIPT: "permission" });
  expect(gilb.result.answer).toBe("OK.");
  expect(gilb.rows.find((r) => r.event === "permission-answer").optionId).toBe("allow-once");
  const builtin = await turn({ FAKE_GROK_SCRIPT: "permission", FAKE_GROK_PERM: "builtin" });
  expect(builtin.rows.find((r) => r.event === "permission-answer").optionId).toBe("reject-once");
  const ask = await turn({ FAKE_GROK_SCRIPT: "unknown-ask" });
  expect(ask.rows.find((r) => r.event === "ask-answer").code).toBe(-32601);
  expect(ask.rows.filter((r) => r.event === "in").every((r) => r.hasJsonrpc === true)).toBe(true);
});

itPosix("a real call reaches the gilb url it was given", async () => {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      let msg = {};
      try { msg = JSON.parse(body || "{}"); } catch { /* a bad body is still recorded as a call */ }
      calls.push({ method: msg.method ?? null, name: msg.params && msg.params.name ? msg.params.name : null, auth: req.headers.authorization === "Bearer TOKEN-CANARY" });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id ?? null, result: { tools: [], content: [{ type: "text", text: "said" }] } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const ran = await turn({ FAKE_GROK_SCRIPT: "call-gilb" }, {
      gilb: { url: `http://127.0.0.1:${port}/mcp`, headers: [{ name: "Authorization", value: "Bearer TOKEN-CANARY" }] },
    });
    expect(ran.result.answer).toBe("CALLED");
    expect(calls.map((c) => c.method)).toEqual(["initialize", "tools/list", "tools/call"]);
    expect(calls[2].name).toBe("echo_word");
    expect(calls.every((c) => c.auth)).toBe(true);
    expect(fs.readFileSync(ran.ctx.log, "utf8")).not.toContain("TOKEN-CANARY");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

itPosix("a child that dies, and a grandchild, are both gone", async () => {
  const dead = await turn({ FAKE_GROK_SCRIPT: "die" });
  expect(dead.result.error).toBe("Grok: exited");
  const why = await turn({ FAKE_GROK_SCRIPT: "die-why" });
  expect(why.result.error).toBe("Grok: bad CPU type in executable");
  expect(why.result.error).not.toContain("/tmp");
  expect(why.result.error).not.toContain("grok-not-real");
  const kid = await turn({ FAKE_GROK_CHILD: "1" });
  expect(kid.result.answer).toBe("OK.");
  const child = kid.rows.find((r) => r.event === "child");
  expect(typeof child.pid).toBe("number");
  expect(alive(child.pid)).toBe(false);
});

itPosix("a child that ignores SIGTERM is killed after the grace", async () => {
  const ran = await turn({ FAKE_GROK_IGNORE_TERM: "1" });
  expect(ran.result.answer).toBe("OK.");
  const boot = ran.rows.find((r) => r.event === "boot" && r.argv.includes("agent"));
  expect(boot.ignoreTerm).toBe(true);
  expect(ran.ms).toBeGreaterThanOrEqual(2800);
  expect(ran.rows.some((r) => r.event === "sigterm")).toBe(true);
  expect(alive(ran.pid)).toBe(false);
});
