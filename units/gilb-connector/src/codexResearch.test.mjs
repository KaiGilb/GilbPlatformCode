// @vitest-environment node
// Release C, batch C1: the Codex research run's hook (what a web run may do), its argv, its version and feature checks.
// Fixtures are real PreToolUse inputs seen on Codex 0.174.0 (user path replaced by /tmp/x).
import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CODEX_DISABLE_FEATURES,
  CODEX_WEB_VERSION_PREFIX,
  codexExecArgs,
  codexWebExecArgs,
  codexWebFeaturesOk,
  codexWebHookCommand,
  codexWebHookDecision,
  codexWebVersionOk,
} from "../connector/gilb-connector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CONNECTOR = join(HERE, "..", "connector", "gilb-connector.mjs");

const base = (tool_name, tool_input, extra = {}) => ({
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

// Real hook inputs (R8, R9b).
const REAL = {
  search: base("webrun", { search_query: [{ q: "Example Domain IANA" }], response_length: "short" }),
  open: base("webrun", { open: [{ ref_id: "https://example.com" }], response_length: "short" }),
  find: base("webrun", { find: [{ ref_id: "turn1view0", pattern: "documents" }, { ref_id: "turn1view0", pattern: "Learn more" }], response_length: "short" }),
  click: base("webrun", { click: [{ ref_id: "turn1view0", id: 0 }], response_length: "short" }),
  image_query: base("webrun", { image_query: [{ q: "waterfalls" }], response_length: "short" }),
  finance: base("webrun", { finance: [{ ticker: "AMD", type: "equity", market: "USA" }], response_length: "short" }),
  weather: base("webrun", { weather: [{ location: "Oslo, Norway" }], response_length: "short" }),
  sports: base("webrun", { sports: [{ fn: "standings", league: "nba" }], response_length: "short" }),
  time: base("webrun", { time: [{ utc_offset: "+01:00" }], response_length: "short" }),
  openPage: base("mcp__GilbPlatform__open_page", { address: "https://nodejs.org/en/download/current/" }),
  save: base("mcp__GilbPlatform__save_findings", { findings: [{ claim: "The latest Node.js LTS version is v26.14.0.", address: "https://nodejs.org/en/download/current/" }] }),
};

describe("codexWebHookDecision: allowed", () => {
  it("a search with response_length short", () => {
    expect(codexWebHookDecision(REAL.search)).toMatchObject({ allow: true, name: "webrun", id: REAL.search.tool_use_id });
  });
  it("a search without response_length", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "node lts" }] })).allow).toBe(true);
  });
  it("four searches in one call", () => {
    const q = [{ q: "a" }, { q: "b" }, { q: "c" }, { q: "d" }];
    expect(codexWebHookDecision(base("webrun", { search_query: q })).allow).toBe(true);
  });
  it("a q of exactly 300 characters", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "x".repeat(300) }] })).allow).toBe(true);
  });
  it("the two GilbPlatform tools, with any input", () => {
    expect(codexWebHookDecision(REAL.openPage).allow).toBe(true);
    expect(codexWebHookDecision(REAL.save).allow).toBe(true);
    expect(codexWebHookDecision(base("mcp__GilbPlatform__open_page", {})).allow).toBe(true);
  });
});

describe("codexWebHookDecision: denied", () => {
  for (const key of ["open", "find", "click", "image_query", "finance", "weather", "sports", "time"]) {
    it(`web sub-command ${key} (real input)`, () => {
      const d = codexWebHookDecision(REAL[key]);
      expect(d.allow).toBe(false);
      expect(d.reason).toBeTruthy();
    });
  }
  it("a search plus an open in one call", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a" }], open: [{ ref_id: "https://example.com" }] })).allow).toBe(false);
  });
  it("a search with an extra key at the top", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a" }], response_length: "short", domains: ["x.com"] })).allow).toBe(false);
  });
  it("a search entry with an extra key", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a", domains: ["x.com"] }] })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a", recency: 3 }] })).allow).toBe(false);
  });
  it("a search entry without q, or with a q that is not a string", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{}] })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: 5 }] })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: ["a"] })).allow).toBe(false);
  });
  it("q empty, too long, or with a line break", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "" }] })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "x".repeat(301) }] })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a\nb" }] })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a\rb" }] })).allow).toBe(false);
  });
  it("search_query empty, five items, or not an array", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [] })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: [1, 2, 3, 4, 5].map((n) => ({ q: "q" + n })) })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: { q: "a" } })).allow).toBe(false);
  });
  it("response_length other than short", () => {
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a" }], response_length: "long" })).allow).toBe(false);
    expect(codexWebHookDecision(base("webrun", { search_query: [{ q: "a" }], response_length: 3 })).allow).toBe(false);
  });
  it("tool_input that is not a plain object", () => {
    for (const bad of [null, [], "x", 5, undefined]) expect(codexWebHookDecision(base("webrun", bad)).allow).toBe(false);
  });
  it("PostToolUse and other event names", () => {
    expect(codexWebHookDecision({ ...REAL.search, hook_event_name: "PostToolUse" }).allow).toBe(false);
    expect(codexWebHookDecision({ ...REAL.search, hook_event_name: "pretooluse" }).allow).toBe(false);
    const { hook_event_name, ...rest } = REAL.search;
    expect(codexWebHookDecision(rest).allow).toBe(false);
  });
  it("apply_patch, shell tools and other mcp names", () => {
    expect(codexWebHookDecision(base("apply_patch", { input: "*** Begin Patch" })).allow).toBe(false);
    expect(codexWebHookDecision(base("Bash", { command: "ls" })).allow).toBe(false);
    expect(codexWebHookDecision(base("mcp__Other__open_page", { address: "https://x.com" })).allow).toBe(false);
    expect(codexWebHookDecision(base("mcp__GilbPlatform__other", {})).allow).toBe(false);
    expect(codexWebHookDecision(base("mcp__GilbPlatform__open_page_x", {})).allow).toBe(false);
    expect(codexWebHookDecision(base("web", { search_query: [{ q: "a" }] })).allow).toBe(false);
  });
  it("non-object input, missing tool_name", () => {
    for (const bad of [null, undefined, "x", 5, [], {}]) expect(codexWebHookDecision(bad).allow).toBe(false);
  });
  it("name and id are cut and carry no line breaks; missing give ? and empty", () => {
    const d = codexWebHookDecision(base("a\nb".repeat(60), {}, { tool_use_id: "i\n".repeat(100) }));
    expect(d.name.length).toBeLessThanOrEqual(80);
    expect(d.name).not.toMatch(/[\r\n]/);
    expect(d.id.length).toBeLessThanOrEqual(120);
    expect(d.id).not.toMatch(/[\r\n]/);
    expect(codexWebHookDecision({})).toMatchObject({ name: "?", id: "" });
    expect(codexWebHookDecision(null)).toMatchObject({ name: "?", id: "" });
  });
});

describe("hook mode (--codex-web-hook), end to end", () => {
  const dirs = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const tmp = () => {
    const d = mkdtempSync(join(tmpdir(), "codex-hook-"));
    dirs.push(d);
    return d;
  };
  const run = (logPath, stdin) =>
    new Promise((resolve) => {
      const proc = spawn(process.execPath, [CONNECTOR, "--codex-web-hook", logPath], { stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      proc.stdout.on("data", (c) => (out += c));
      proc.stderr.on("data", (c) => (err += c));
      proc.stdin.on("error", () => undefined);
      proc.on("close", (code) => resolve({ code, out, err }));
      proc.stdin.end(stdin);
    });
  // Codex 0.174 (hooks/src/events/pre_tool_use.rs): exit 2 with a non-empty stderr blocks whatever stdout holds; exit 0 with stdout that does not
  // start with { or [ is ignored, so a deny must never travel on stdout.
  const isDeny = (r) => r.code === 2 && r.out === "" && r.err.trim().length > 0 && !r.err.trim().includes("\n");
  it("allow: no stdout, exit 0, one log line without query text", async () => {
    const log = join(tmp(), "hook.log");
    const r = await run(log, JSON.stringify(REAL.search));
    expect(r.code).toBe(0);
    expect(r.out).toBe("");
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({ v: 1, id: REAL.search.tool_use_id, name: "webrun", allow: true, keys: ["response_length", "search_query"] });
    expect(lines[0]).not.toContain("Example Domain");
  });
  it("deny: exit 2, the reason on stderr, nothing on stdout, a log line", async () => {
    const log = join(tmp(), "hook.log");
    const r = await run(log, JSON.stringify(REAL.open));
    expect(isDeny(r)).toBe(true);
    expect(r.err.trim()).toBe("only a web search is allowed");
    const line = JSON.parse(readFileSync(log, "utf8").trim());
    expect(line).toEqual({ v: 1, id: REAL.open.tool_use_id, name: "webrun", allow: false, keys: ["open", "response_length"] });
    expect(readFileSync(log, "utf8")).not.toContain("example.com");
  });
  it("two calls append two lines", async () => {
    const log = join(tmp(), "hook.log");
    await run(log, JSON.stringify(REAL.search));
    await run(log, JSON.stringify(REAL.click));
    expect(readFileSync(log, "utf8").trim().split("\n")).toHaveLength(2);
  });
  it("garbage stdin: deny", async () => {
    const log = join(tmp(), "hook.log");
    const r = await run(log, "this is not json {");
    expect(isDeny(r)).toBe(true);
    expect(JSON.parse(readFileSync(log, "utf8").trim()).allow).toBe(false);
  });
  it("empty stdin: deny", async () => {
    const r = await run(join(tmp(), "hook.log"), "");
    expect(isDeny(r)).toBe(true);
  });
  it("stdin over 1 MB: deny", async () => {
    const big = JSON.stringify(base("webrun", { search_query: [{ q: "a" }] }, { pad: "x".repeat(1_100_000) }));
    const r = await run(join(tmp(), "hook.log"), big);
    expect(isDeny(r)).toBe(true);
  });
  it("unwritable log path: deny even for an allowed call", async () => {
    const log = join(tmp(), "no-such-folder", "deeper", "hook.log");
    const r = await run(log, JSON.stringify(REAL.search));
    expect(isDeny(r)).toBe(true);
    expect(existsSync(log)).toBe(false);
  });
  it("a log that cannot be written: the reason says so", async () => {
    const r = await run(join(tmp(), "no-such-folder", "hook.log"), JSON.stringify(REAL.search));
    expect(r.err.trim()).toBe("the research log could not be written");
  });
  it("a hook that is not started with a log path: deny", async () => {
    const r = await new Promise((resolve) => {
      const proc = spawn(process.execPath, [CONNECTOR, "--codex-web-hook"], { stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      proc.stdout.on("data", (c) => (out += c));
      proc.stderr.on("data", (c) => (err += c));
      proc.stdin.on("error", () => undefined);
      proc.on("close", (code) => resolve({ code, out, err }));
      proc.stdin.end(JSON.stringify(REAL.search));
    });
    expect(isDeny(r)).toBe(true);
  });
  it("needs no --hop and no --turn", async () => {
    const r = await run(join(tmp(), "hook.log"), JSON.stringify(REAL.save));
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
  });
});

describe("codexWebExecArgs", () => {
  const input = { dir: "/tmp/run", instructionsPath: "/tmp/run/instr.md", nestedArgs: ["/tmp/c.mjs", "--hop-web"], disable: CODEX_DISABLE_FEATURES, hookCommand: "node /tmp/c.mjs --codex-web-hook /tmp/run/hook.log", model: "gpt-x", nodePath: "/usr/bin/node" };

  it("is the hand-off argv with exactly the web changes (full snapshot)", () => {
    const expectedDisable = CODEX_DISABLE_FEATURES.filter((n) => n !== "hooks" && n !== "multi_agent_v2");
    expect(codexWebExecArgs(input)).toEqual([
      "exec",
      "--json",
      "--skip-git-repo-check",
      "--ephemeral",
      "--ignore-user-config",
      "--strict-config",
      "-C",
      "/tmp/run",
      "-s",
      "read-only",
      "-c",
      'mcp_servers.GilbPlatform.command="/usr/bin/node"',
      "-c",
      'mcp_servers.GilbPlatform.args=["/tmp/c.mjs", "--hop-web"]',
      "-c",
      'mcp_servers.GilbPlatform.default_tools_approval_mode="approve"',
      "-c",
      "mcp_servers.GilbPlatform.startup_timeout_sec=90",
      "-c",
      expect.stringMatching(/^mcp_servers\.GilbPlatform\.tool_timeout_sec=\d+$/),
      "-c",
      'model_instructions_file="/tmp/run/instr.md"',
      "-c",
      'web_search="cached"',
      ...expectedDisable.flatMap((n) => ["--disable", n]),
      "-m",
      "gpt-x",
      "--dangerously-bypass-hook-trust",
      "-c",
      "features.multi_agent_v2.enabled=true",
      "-c",
      "features.multi_agent_v2.disable_native_tools=true",
      "-c",
      'hooks.PreToolUse=[{hooks=[{type="command",command="node /tmp/c.mjs --codex-web-hook /tmp/run/hook.log",onFailure="block"}]}]',
      "-c",
      "skills.include_instructions=false",
      "-c",
      "skills.bundled.enabled=false",
      "-c",
      "project_doc_max_bytes=0",
      "-c",
      "project_root_markers=[]",
      "-",
    ]);
  });
  it("the plain argv differs only by web_search, hooks, multi_agent_v2 and the added flags", () => {
    const plain = codexExecArgs(input);
    const web = codexWebExecArgs(input);
    expect(plain).toContain('web_search="disabled"');
    expect(web).not.toContain('web_search="disabled"');
    expect(web).toContain("-s");
    expect(web[web.indexOf("-s") + 1]).toBe("read-only");
    for (const f of ["--ignore-user-config", "--strict-config", "--ephemeral", "--dangerously-bypass-hook-trust"]) expect(web).toContain(f);
    expect(web.at(-1)).toBe("-");
  });
  it("does not disable hooks or multi_agent_v2, and still disables the shell", () => {
    const web = codexWebExecArgs(input);
    const disabled = web.flatMap((a, i) => (a === "--disable" ? [web[i + 1]] : []));
    expect(disabled).not.toContain("hooks");
    expect(disabled).not.toContain("multi_agent_v2");
    expect(disabled).toContain("shell_tool");
    expect(disabled).toContain("multi_agent");
  });
  it("the hook blocks on failure, never continues", () => {
    const hook = codexWebExecArgs(input).find((a) => a.startsWith("hooks.PreToolUse="));
    expect(hook).toContain('onFailure="block"');
    expect(hook).not.toContain("continue");
  });
  it("a hook command with quotes and backslashes is escaped as a TOML string", () => {
    const hook = codexWebExecArgs({ ...input, hookCommand: 'a "b" \\c' }).find((a) => a.startsWith("hooks.PreToolUse="));
    expect(hook).toContain('command="a \\"b\\" \\\\c"');
  });
  it("throws when the plain argv has no web_search pair", async () => {
    // Simulated by an input whose disable list is fine but codexExecArgs is replaced: the helper is tested through its exported guard.
    const mod = await import("../connector/gilb-connector.mjs");
    expect(() => mod.codexWebArgsFrom(["exec", "-"], input)).toThrow(/web_search/);
  });
});

describe("codex version and features", () => {
  it("version prefix 0.174.", () => {
    expect(CODEX_WEB_VERSION_PREFIX).toBe("0.174.");
    expect(codexWebVersionOk("0.174.0")).toBe(true);
    expect(codexWebVersionOk("0.174.9")).toBe(true);
    expect(codexWebVersionOk("0.175.0")).toBe(false);
    expect(codexWebVersionOk("0.17.4")).toBe(false);
    expect(codexWebVersionOk("1.0.174.0")).toBe(false);
    expect(codexWebVersionOk("")).toBe(false);
    expect(codexWebVersionOk(undefined)).toBe(false);
    expect(codexWebVersionOk(174)).toBe(false);
  });
  it("features: hooks, multi_agent_v2, code_mode_host and shell_tool must all be known", () => {
    const all = ["hooks", "multi_agent_v2", "code_mode_host", "shell_tool", "apps"];
    expect(codexWebFeaturesOk(all)).toBe(true);
    for (const missing of ["hooks", "multi_agent_v2", "code_mode_host", "shell_tool"]) {
      expect(codexWebFeaturesOk(all.filter((n) => n !== missing))).toBe(false);
    }
    expect(codexWebFeaturesOk([])).toBe(false);
  });
});

describe("codexWebHookCommand quoting", () => {
  it("darwin: single quotes, a space in the path stays in one word", () => {
    expect(codexWebHookCommand("/usr/local/bin/node", "/Users/a b/Library/Application Support/gilb/connector.mjs", "/Users/a b/tmp/hook.log", "darwin")).toBe(
      "'/usr/local/bin/node' '/Users/a b/Library/Application Support/gilb/connector.mjs' --codex-web-hook '/Users/a b/tmp/hook.log'",
    );
  });
  it("linux: an apostrophe is escaped", () => {
    expect(codexWebHookCommand("/usr/bin/node", "/home/o'neil/c.mjs", "/tmp/h.log", "linux")).toBe(
      "'/usr/bin/node' '/home/o'\\''neil/c.mjs' --codex-web-hook '/tmp/h.log'",
    );
  });
  it("win32: double quotes around each path (Codex wraps the line in one more pair for cmd /C)", () => {
    expect(codexWebHookCommand("C:\\Program Files\\nodejs\\node.exe", "C:\\Users\\Ann Lee\\AppData\\c.mjs", "C:\\Users\\Ann Lee\\Temp\\h.log", "win32")).toBe(
      '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Ann Lee\\AppData\\c.mjs" --codex-web-hook "C:\\Users\\Ann Lee\\Temp\\h.log"',
    );
  });
  it("defaults to this platform", () => {
    expect(codexWebHookCommand("/n", "/s", "/l")).toBe(codexWebHookCommand("/n", "/s", "/l", process.platform));
  });
});

// The real command string, run the way Codex runs it: through a login shell whose profile prints a banner to stdout first.
describe.skipIf(process.platform === "win32")("the hook command string behind a shell profile banner", () => {
  const dirs = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const viaShell = (input, logPath) =>
    new Promise((resolve) => {
      const command = codexWebHookCommand(process.execPath, CONNECTOR, logPath);
      const proc = spawn("/bin/sh", ["-c", `echo PROFILE BANNER; ${command}`], { stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      proc.stdout.on("data", (c) => (out += c));
      proc.stderr.on("data", (c) => (err += c));
      proc.stdin.on("error", () => undefined);
      proc.on("close", (code) => resolve({ code, out, err }));
      proc.stdin.end(JSON.stringify(input));
    });
  const logFile = () => {
    const d = mkdtempSync(join(tmpdir(), "codex-hook-sh-"));
    dirs.push(d);
    return join(d, "hook.log");
  };
  it("deny: exit 2 and the reason on stderr, though stdout holds a banner", async () => {
    const r = await viaShell(REAL.click, logFile());
    expect(r.code).toBe(2);
    expect(r.err.trim()).toBe("only a web search is allowed");
    expect(r.out.trim()).toBe("PROFILE BANNER");
  });
  it("deny of a tool that is not allowed: exit 2", async () => {
    const r = await viaShell(base("shell", { command: "ls" }), logFile());
    expect(r.code).toBe(2);
    expect(r.err.trim()).toBe("this tool is not allowed in a research run");
  });
  it("garbage input: exit 2", async () => {
    const r = await new Promise((resolve) => {
      const proc = spawn("/bin/sh", ["-c", `echo PROFILE BANNER; ${codexWebHookCommand(process.execPath, CONNECTOR, logFile())}`], { stdio: ["pipe", "pipe", "pipe"] });
      let err = "";
      proc.stderr.on("data", (c) => (err += c));
      proc.stdin.on("error", () => undefined);
      proc.on("close", (code) => resolve({ code, err }));
      proc.stdin.end("not json");
    });
    expect(r.code).toBe(2);
    expect(r.err.trim().length).toBeGreaterThan(0);
  });
  it("allow: exit 0", async () => {
    const log = logFile();
    const r = await viaShell(REAL.search, log);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(JSON.parse(readFileSync(log, "utf8").trim()).allow).toBe(true);
  });
  it("a path with a space and an apostrophe still works", async () => {
    const d = mkdtempSync(join(tmpdir(), "codex hook o'neil "));
    dirs.push(d);
    const r = await viaShell(REAL.openPage, join(d, "hook.log"));
    expect(r.code).toBe(0);
    expect(existsSync(join(d, "hook.log"))).toBe(true);
  });
});
