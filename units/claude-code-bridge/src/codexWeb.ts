// Copied from units/gilb-connector/src/connector.ts at e619453b (PR #346, research on Codex: one codex exec per hop, a PreToolUse hook, a reader that checks every stream item against the hook's log).
// Keep in step: codexWebDrift.test.mjs compares every function below with the connector's, apart from the named changes (the MCP server is the bridge's HTTP server "gilb", the reader gives
// result addresses to a callback instead of a file). Changing a function here without the connector, or the connector without this file, fails that test.
import { appendFileSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { posix as posixPath, win32 as win32Path } from "node:path";


/** The bridge's MCP server is named gilb (the connector's is GilbPlatform). Codex names its tool calls mcp__<server>__<tool>, and an mcp_tool_call item carries the server's name. */
export const CODEX_WEB_SERVER = "gilb";
/** The bridge's MCP tool wait for a research hop: the thread config's own 2000 seconds. */
const MCP_TOOL_TIMEOUT_MS = 2000 * 1000;


const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The details object of codex doctor's auth check: the flat `checks["auth.credentials"]` (Codex 0.167), else the nested `checks.auth.credentials`. */
function codexAuthDetails(doctor: unknown): Record<string, unknown> | undefined {
  const checks = isRecord(doctor) ? doctor.checks : undefined;
  if (!isRecord(checks)) return undefined;
  const flat = checks["auth.credentials"];
  if (isRecord(flat) && isRecord(flat.details)) return flat.details;
  const auth = checks.auth;
  const nested = isRecord(auth) ? auth.credentials : undefined;
  return isRecord(nested) && isRecord(nested.details) ? nested.details : undefined;
}

/** The sign-in mode `codex doctor --json` reports ("chatgpt", "apikey", ...), or undefined when it cannot be read. */
export function codexStoredAuthMode(doctor: unknown): string | undefined {
  const flat = isRecord(doctor) && isRecord(doctor.checks) ? doctor.checks["auth.credentials"] : undefined;
  const flatMode = isRecord(flat) && isRecord(flat.details) ? flat.details["stored auth mode"] : undefined;
  if (typeof flatMode === "string") return flatMode;
  const mode = codexAuthDetails(doctor)?.["stored auth mode"];
  return typeof mode === "string" ? mode : undefined;
}

export function codexStoredApiKey(doctor: unknown): unknown {
  return codexAuthDetails(doctor)?.["stored API key"];
}

/** Codex features a hand-off must not have: shells, other agents, browsers, plugins, memory. Never code_mode_host (the MCP tools need it). */
export const CODEX_DISABLE_FEATURES = [
  "shell_tool",
  "unified_exec",
  "apps",
  "plugins",
  "multi_agent",
  "multi_agent_v2",
  "view_image",
  "image_generation",
  "goals",
  "computer_use",
  "browser_use",
  "browser_use_external",
  "tool_suggest",
  "skill_search",
  "in_app_browser",
  "hooks",
  "sleep_tool",
  "remote_plugin",
  "incremental_tools",
  "request_permissions_tool",
  "write_stdin_approval",
  "memories",
  "collaboration_modes",
  "default_mode_request_user_input",
  "multi_agent_v2_dynamic_tools",
  "agent_message_board",
  "runtime_agent_instances",
  "wake_on_agent_messages",
  "enable_fanout",
  "skill_mcp_dependency_install",
  "shell_snapshot",
  "unified_exec_tty",
  "browser_use_full_cdp_access",
  "plugin_sharing",
  "plugin_discovery_prefetch",
];

/** A TOML basic string. JSON escaping is valid TOML escaping, except that TOML also wants U+007F escaped. */
export function tomlString(value: string): string {
  return JSON.stringify(value).replace(/\u007f/g, "\\u007F");
}

export function tomlStringArray(values: readonly string[]): string {
  return "[" + values.map(tomlString).join(", ") + "]";
}

/** The feature names in `codex features list`: ANSI colour, indent, bullets, CRLF and blank lines are all tolerated. */
export function parseCodexFeatureNames(output: string): string[] {
  return output
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:\*|-|\u2022)\s+/, "").split(/\s+/)[0] ?? "")
    .filter((name) => name !== "");
}

/** The argv of `codex exec` for one hand-off. The prompt comes on stdin (the last `-`); the system text is in a file, not here. */
export function codexExecArgs(input: {
  dir: string;
  instructionsPath: string;
  mcpUrl: string;
  disable: readonly string[];
  model?: string | undefined;
}): string[] {
  const args = [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--ephemeral",
    "--ignore-user-config",
    "--strict-config",
    "-C",
    input.dir,
    "-s",
    "read-only",
    "-c",
    `mcp_servers.gilb.url=${tomlString(input.mcpUrl)}`,
    "-c",
    'mcp_servers.gilb.default_tools_approval_mode="approve"',
    "-c",
    "mcp_servers.gilb.startup_timeout_sec=30",
    "-c",
    `mcp_servers.gilb.tool_timeout_sec=${Math.ceil(MCP_TOOL_TIMEOUT_MS / 1000)}`,
    "-c",
    `model_instructions_file=${tomlString(input.instructionsPath)}`,
    "-c",
    'web_search="disabled"',
  ];
  for (const name of input.disable) args.push("--disable", name);
  if (input.model !== undefined) args.push("-m", input.model);
  args.push("-");
  return args;
}

/** The Codex build the research run (web search through Codex) is measured on. Another line is not trusted until it is measured. */
export const CODEX_WEB_VERSION_PREFIX = "0.174.";

export function codexWebVersionOk(version: unknown): boolean {
  return typeof version === "string" && version.startsWith(CODEX_WEB_VERSION_PREFIX);
}

/** The feature list must still know the four names the research argv relies on (hooks, multi_agent_v2 stay on; code_mode_host and shell_tool are the known-list check). */
export function codexWebFeaturesOk(names: readonly string[]): boolean {
  return ["hooks", "multi_agent_v2", "code_mode_host", "shell_tool"].every((name) => names.includes(name));
}

/**
 * The hook's command line, as Codex 0.174 runs it. Source: codex-rs/hooks/src/engine/command_runner.rs (rust-v0.174.0), build_command():
 *  - macOS and Linux: `$SHELL -lc <command>` (a login shell; /bin/sh when SHELL is not set). The whole string is one shell line, so
 *    each path is POSIX single-quoted (an apostrophe is written '\'').
 *  - Windows: `%COMSPEC% /C` (cmd.exe) with the line given raw as `"<command>"`. cmd drops that outer pair and keeps the inner ones,
 *    so each path is double-quoted. A Windows path cannot hold a double quote.
 * There is no argv split and no `command_windows` use here: the one string works on all three.
 */
export function codexWebHookCommand(nodePath: string, selfFile: string, logPath: string, platform: string = process.platform): string {
  const quote = platform === "win32" ? (value: string) => `"${value}"` : (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
  return `${quote(nodePath)} ${quote(selfFile)} --codex-web-hook ${quote(logPath)}`;
}

const WEB_HOOK_ALLOWED_MCP = new Set([`mcp__${CODEX_WEB_SERVER}__open_page`, `mcp__${CODEX_WEB_SERVER}__save_findings`]);
const WEB_HOOK_SEARCH_MAX = 4;
const WEB_HOOK_Q_MAX = 300;
const WEB_HOOK_RESPONSE_LENGTHS = new Set(["short"]);

/** What a Codex research run may do (PreToolUse). Pure. Allowed: a web search (only that sub-command), open_page and save_findings of the GilbPlatform server. Everything else is denied. */
export function codexWebHookDecision(input: unknown): { allow: true; name: string; id: string } | { allow: false; reason: string; name: string; id: string } {
  const rec = isRecord(input) ? input : {};
  const name = typeof rec.tool_name === "string" ? rec.tool_name.replace(/[\r\n]/g, " ").slice(0, 80) : "?";
  const id = typeof rec.tool_use_id === "string" ? rec.tool_use_id.replace(/[\r\n]/g, " ").slice(0, 120) : "";
  const deny = (reason: string) => ({ allow: false as const, reason, name, id });
  if (!isRecord(input)) return deny("not a hook input");
  if (input.hook_event_name !== "PreToolUse") return deny("not a PreToolUse event");
  const tool = input.tool_name;
  if (typeof tool === "string" && WEB_HOOK_ALLOWED_MCP.has(tool)) return { allow: true, name, id };
  if (tool !== "webrun") return deny("this tool is not allowed in a research run");
  const args = input.tool_input;
  if (!isRecord(args)) return deny("the web call has no arguments");
  const keys = Object.keys(args).sort().join(",");
  if (keys !== "search_query" && keys !== "response_length,search_query") return deny("only a web search is allowed");
  if (args.response_length !== undefined && !(typeof args.response_length === "string" && WEB_HOOK_RESPONSE_LENGTHS.has(args.response_length))) {
    return deny("response_length is not a known value");
  }
  const queries = args.search_query;
  if (!Array.isArray(queries) || queries.length < 1 || queries.length > WEB_HOOK_SEARCH_MAX) return deny("a search call has one to four queries");
  for (const entry of queries) {
    if (!isRecord(entry) || Object.keys(entry).length !== 1 || typeof entry.q !== "string") return deny("a query is only a q");
    if (entry.q.length < 1 || entry.q.length > WEB_HOOK_Q_MAX || /[\r\n]/.test(entry.q)) return deny("a query is one line of 1 to 300 characters");
  }
  return { allow: true, name, id };
}

const WEB_HOOK_STDIN_MAX = 1024 * 1024;

/**
 * The hook process (--codex-web-hook LOG): decides one tool call and writes one line to LOG. No sign-in, no network.
 * Codex runs it through `$SHELL -lc`, and a profile may print a banner to stdout first. Codex (hooks/src/events/pre_tool_use.rs, rust-v0.174.0)
 * ignores exit 0 with stdout that does not start with { or [, so a deny on stdout would let the call run. So: allow is exit 0 with no output;
 * deny is the reason, one non-empty line, on STDERR and exit 2 (a block whatever stdout holds). Every error is a deny.
 */
export async function codexWebHookMain(logPath: string | undefined): Promise<void> {
  let denyReason: string | undefined;
  try {
    let text = "";
    let tooBig = false;
    let bytes = 0;
    for await (const chunk of process.stdin) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      bytes += buf.length;
      if (bytes > WEB_HOOK_STDIN_MAX) {
        tooBig = true;
        break;
      }
      text += buf.toString("utf8");
    }
    let parsed: unknown;
    try {
      parsed = tooBig ? undefined : JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const decision = tooBig ? ({ allow: false, reason: "the hook input is too large", name: "?", id: "" } as const) : codexWebHookDecision(parsed);
    const keys = isRecord(parsed) && isRecord(parsed.tool_input) ? Object.keys(parsed.tool_input).sort() : [];
    let logged = false;
    try {
      if (logPath !== undefined && logPath !== "") {
        appendFileSync(logPath, JSON.stringify({ v: 1, id: decision.id, name: decision.name, allow: decision.allow, keys }) + "\n");
        logged = true;
      }
    } catch {
      logged = false;
    }
    if (!logged) denyReason = "the research log could not be written";
    else if (!decision.allow) denyReason = decision.reason;
  } catch {
    denyReason = "the research hook failed";
  }
  if (denyReason === undefined) process.exit(0);
  const line = denyReason.replace(/[\r\n]+/g, " ").trim() || "denied";
  await new Promise<void>((done) => {
    process.stderr.write(`${line}\n`, () => done());
  });
  process.exit(2);
}

/**
 * What `--ignore-user-config` does NOT keep out of a Codex 0.174 run, and what closes each one. Read in rust-v0.174.0:
 *
 * 1. Skills catalog (names, descriptions and the home path of every skill under ~/.agents/skills, $CODEX_HOME/skills and a git ancestor's .agents/skills).
 *    codex-rs/ext/skills/src/extension.rs contribute*(): the catalog is added only when `config.include_instructions` is true, and
 *    codex-rs/config/src/skills_config.rs: `[skills] include_instructions` (bool) turns it off; `[skills.bundled] enabled` turns the bundled ones off.
 *    There is NO feature named `skills` (`codex features list`; `--disable skills` stops with "Unknown feature flag: skills"). Closed by -c flags.
 * 2. AGENTS.md of the repository around the run's folder: codex-rs/core/src/agents_md.rs load_project_instructions() walks from the folder up to the
 *    first `project_root_markers` entry (default `.git`) and returns at once when `project_doc_max_bytes == 0`. Closed by
 *    `project_doc_max_bytes=0`, and `project_root_markers=[]` (an empty list disables the walk upwards) as a second lock.
 * 3. $CODEX_HOME/AGENTS.override.md or AGENTS.md: codex-rs/codex-home/src/instructions/mod.rs CodexHomeUserInstructionsProvider, which the CLI
 *    (codex-rs/cli/src/main.rs) always installs on the home it resolved. codex-rs/core/src/agents_md_manager.rs refresh() adds its text through
 *    `with_instructions()` whatever `project_doc_max_bytes` is. No config key, feature or flag turns it off, and CODEX_HOME may not be changed
 *    (it holds the sign-in). Closed by refusing the run (codexOwnSetupFiles).
 * 4. Hooks: codex-rs/hooks/src/engine/discovery.rs discover_handlers() loads, for EVERY config layer, `hooks.json` from layer.hooks_config_folder()
 *    (codex-rs/config/src/state.rs: the folder of the layer's config file) and the `[hooks]` of its config.toml. `--ignore-user-config`
 *    (codex-rs/config/src/loader/mod.rs load_user_config_layer) only empties the user layer's TOML: its folder, $CODEX_HOME, still gives hooks.json.
 *    The layers are: packaged defaults, MDM, system (/etc/codex), cloud, user ($CODEX_HOME), project (.codex folders: loaded only when the project is trusted),
 *    session flags (ours); plus admin requirements (managed hooks: requirements.toml, MDM, cloud) and plugin hooks (core/src/session/plugin_selection.rs;
 *    off with the `plugins` feature, which CODEX_DISABLE_FEATURES turns off). `allow_managed_hooks_only` is a requirement an administrator sets;
 *    no -c key sets it, and `hooks.state` switches single hooks by their hash, which cannot be known ahead.
 *    `--dangerously-bypass-hook-trust` (needed for OUR hook) trusts all of them. So no switch removes the person's hooks. Closed by refusing the run
 *    when $CODEX_HOME/hooks.json or the system hooks.json is a file. Left open on purpose: hooks an administrator enforces (requirements.toml, MDM,
 *    /etc/codex/config.toml [hooks]) are the machine's policy, not the person's; they cannot be seen without reading those files.
 */
const CODEX_WEB_ISOLATION_ARGS: readonly string[] = [
  "-c",
  "skills.include_instructions=false",
  "-c",
  "skills.bundled.enabled=false",
  "-c",
  "project_doc_max_bytes=0",
  "-c",
  "project_root_markers=[]",
];

/** The research argv from a plain hand-off argv: only the web changes. Throws when the plain argv no longer carries web_search="disabled". */
export function codexWebArgsFrom(plain: readonly string[], input: { hookCommand: string }): string[] {
  const at = plain.indexOf('web_search="disabled"');
  if (at < 1 || plain[at - 1] !== "-c") throw new Error('codexExecArgs no longer has web_search="disabled"; the research argv was not built.');
  const args = [...plain];
  args[at] = 'web_search="cached"';
  const last = args.pop();
  if (last !== "-") throw new Error("codexExecArgs no longer ends with the prompt marker; the research argv was not built.");
  args.push(
    "--dangerously-bypass-hook-trust",
    "-c",
    "features.multi_agent_v2.enabled=true",
    "-c",
    "features.multi_agent_v2.disable_native_tools=true",
    "-c",
    `hooks.PreToolUse=[{hooks=[{type="command",command=${tomlString(input.hookCommand)},onFailure="block"}]}]`,
    ...CODEX_WEB_ISOLATION_ARGS,
    "-",
  );
  return args;
}

/** The argv of `codex exec` for a research run: a hand-off's argv with web search cached, hooks and multi_agent_v2 left on, and a PreToolUse hook that blocks on failure. */
export function codexWebExecArgs(input: {
  dir: string;
  instructionsPath: string;
  mcpUrl: string;
  disable: readonly string[];
  hookCommand: string;
  model?: string | undefined;
}): string[] {
  const disable = input.disable.filter((name) => name !== "hooks" && name !== "multi_agent_v2");
  return codexWebArgsFrom(codexExecArgs({ ...input, disable }), input);
}

/** What a stat said about a path: a file (and how long), or nothing. The only thing the refusal below ever learns about a file of the person's. */
export type CodexProbe = (path: string) => { file: boolean; size: number } | undefined;

const probeByStat: CodexProbe = (path) => {
  try {
    const info = statSync(path);
    return { file: info.isFile(), size: info.size };
  } catch {
    return undefined;
  }
};

/**
 * The files of the person's own Codex setup that a research run would load (see the comment at CODEX_WEB_ISOLATION_ARGS): hook files (the home's
 * hooks.json, the system hooks.json) and global instructions (the home's AGENTS.override.md and AGENTS.md, when they hold something).
 * The home is resolved as Codex does: CODEX_HOME when it is set and not empty, else ~/.codex. Only a stat is made, never a read.
 */
export function codexOwnSetupFiles(env: NodeJS.ProcessEnv, platform: string = process.platform, probe: CodexProbe = probeByStat): { hooks: string[]; instructions: string[] } {
  const path = platform === "win32" ? win32Path : posixPath;
  const home = env.CODEX_HOME !== undefined && env.CODEX_HOME !== "" ? env.CODEX_HOME : path.join((platform === "win32" ? env.USERPROFILE : env.HOME) || homedir(), ".codex");
  const systemDir = platform === "win32" ? path.join(env.ProgramData || env.PROGRAMDATA || "C:\\ProgramData", "OpenAI", "Codex") : "/etc/codex";
  const isFile = (file: string, needContent: boolean): boolean => {
    const found = probe(file);
    return found !== undefined && found.file && (!needContent || found.size > 0);
  };
  const hooks = [path.join(home, "hooks.json"), path.join(systemDir, "hooks.json")].filter((file) => isFile(file, false));
  const instructions = [path.join(home, "AGENTS.override.md"), path.join(home, "AGENTS.md")].filter((file) => isFile(file, true));
  return { hooks, instructions };
}

/**
 * SEC1 F7 (bridge only): how a path of the person's own Codex setup is shown to the page. A path under the person's home folder is written with `~` in place of it;
 * the system folder has no user name and stays; any other path is shown as its file name only. No absolute path with a user name leaves the computer.
 */
export function codexSetupPathShown(file: string, env: NodeJS.ProcessEnv, platform: string = process.platform): string {
  const path = platform === "win32" ? win32Path : posixPath;
  const home = (platform === "win32" ? env.USERPROFILE : env.HOME) || homedir();
  const systemDir = platform === "win32" ? path.join(env.ProgramData || env.PROGRAMDATA || "C:\\ProgramData", "OpenAI", "Codex") : "/etc/codex";
  const under = (root: string): string | undefined => {
    const rel = path.relative(root, file);
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? rel : undefined;
  };
  const inHome = under(home);
  if (inHome !== undefined) return `~${path.sep}${inHome}`;
  if (under(systemDir) !== undefined) return file;
  return path.basename(file);
}

/**
 * The sentence that refuses a research run on Codex when the person's own hooks would load, or undefined when none would.
 * Global instructions (AGENTS.md, AGENTS.override.md) deliberately do NOT refuse (Kai-Zen decision, release C batch C5): the file goes only to
 * OpenAI, which already gets it in every Codex use; the run has no way to send it to anyone else (search is OpenAI's stored index, open_page only
 * opens addresses the search returned); refusing would block most Codex users. Accepted limit, recorded in the vault decision.
 */
export function codexResearchOwnSetupRefusal(env: NodeJS.ProcessEnv, platform: string = process.platform, probe: CodexProbe = probeByStat): string | undefined {
  const found = codexOwnSetupFiles(env, platform, probe);
  const one = (file: string): string => codexSetupPathShown(file, env, platform).replace(/[\r\n]+/g, " ").slice(0, 200);
  if (found.hooks.length > 0) {
    return `Research on Codex cannot run while your Codex has its own hooks (${one(found.hooks[0] as string)}). Use Claude Code for research, or remove those hooks.`;
  }
  return undefined;
}

/** One line of the guard's log, as the hook writes it. */
export interface HookLogRecord {
  v: 1;
  id: string;
  name: string;
  allow: boolean;
  keys: string[];
}

/**
 * The guard's log, read fresh: its lines, or null when the file cannot be read or a line is not a record of the hook (v 1, text id, text name,
 * true or false allow). A last line with no line break that does not parse is a write in progress and is left out.
 */
export function readHookLog(file: string): HookLogRecord[] | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const lines = text.split("\n");
  const out: HookLogRecord[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").replace(/\r$/, "");
    if (line.trim() === "") continue;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      if (i === lines.length - 1) continue;
      return null;
    }
    if (!isRecord(row) || row.v !== 1 || typeof row.id !== "string" || typeof row.name !== "string" || typeof row.allow !== "boolean") return null;
    out.push({ v: 1, id: row.id, name: row.name, allow: row.allow, keys: Array.isArray(row.keys) ? row.keys.filter((k): k is string => typeof k === "string") : [] });
  }
  return out;
}

/** The notice `codex exec --json` prints, twice, when the hook trust is bypassed (item of type error, Codex 0.174.0). Any other error stops a research run. */
const CODEX_WEB_BYPASS_NOTICE = "`--dangerously-bypass-hook-trust` is enabled. Enabled hooks may run without review for this invocation.";

const CODEX_WEB_PLATFORM_TOOLS = ["open_page", "save_findings"] as const;

const CODEX_WEB_NAMES: ReadonlySet<string> = new Set(["webrun", ...CODEX_WEB_PLATFORM_TOOLS.map((tool) => `mcp__${CODEX_WEB_SERVER}__${tool}`)]);

/** What the reader needs of the hop's progress record (the connector's HopProgress has more fields). */
export interface HopProgress {
  lastText: string;
  toolCalls: string[];
}
export type HopOutcome = { text: string } | { error: string };
export interface HopLineReader {
  onEvent(event: unknown, progress: HopProgress, kill: () => void): void;
  outcome(stderr: string): HopOutcome;
  /** A reader that stopped the run itself says so, so a time limit that comes later is still an error and never a partial answer. */
  stopped?(): boolean;
}

const TOOL_CALLS_MAX = 60;

const TOOL_CALL_CHARS = 200;

const TOOL_TAG_KEYS = ["tag", "unitTag", "table", "entity"] as const;

/** Name plus tag, unitTag, table and entity only. Any other input field (a body, a token, a file) is left out. */
function toolCallLine(name: string, input: unknown): string {
  let line = name;
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const row = input as Record<string, unknown>;
    for (const key of TOOL_TAG_KEYS) {
      const value = row[key];
      if (typeof value !== "string" || value === "") continue;
      line += ` ${key}=${value}`;
    }
  }
  return line.slice(0, TOOL_CALL_CHARS);
}

const PAGE_ADDRESS_MAX = 250;

/** An address from a search result that may be opened later: http or https, at most 250 characters, one line. */
function searchResultAddress(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > PAGE_ADDRESS_MAX || /[\r\n]/.test(value)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
}

function safeTail(stderr: string): string {
  if (/dpop|authorization|bearer |api[_-]?key|token|proof/i.test(stderr)) return "";
  const tail = stderr.trim().split("\n").slice(-2).join(" ");
  return tail ? ` ${tail}` : "";
}

/** One stderr line for a Codex research run that was stopped: the hop id and the reason. Never an input, a name from the stream or a page. */
function logCodexWebStopped(hopId: string, reason: string): void {
  try {
    process.stderr.write(`gilb-bridge: research run ${hopId.slice(0, 40)} stopped: ${reason}\n`);
  } catch {
    // A line that cannot be written adds nothing.
  }
}

/**
 * Reads the Codex research run's stream (`codex exec --json`) against the guard's own log (what the PreToolUse hook allowed, written before Codex runs a call).
 *  - a web_search item must be a search whose (last) id is an allow record of webrun in the log; its result addresses go to the addresses file;
 *  - an mcp_tool_call must be open_page or save_findings of GilbPlatform, and no more of them than the log allowed;
 *  - an item of any other type, and any error but the hook-trust notice, stops the run (kill, then an error outcome).
 * The run's own text is never the answer. `stopped()` tells the supervisor the reader ended the run.
 */
export function codexWebReader(onAddress: (address: string) => void, hookLog: string, hopId: string): HopLineReader {
  let stopReason: string | undefined;
  let failed: string | undefined;
  let completed = false;
  let sawTool = false;
  const mcpItems = new Map<string, Set<string>>();
  const stop = (reason: string, kill: () => void): void => {
    if (stopReason !== undefined) return;
    stopReason = reason;
    logCodexWebStopped(hopId, reason);
    kill();
  };
  /** The log at this moment, or the reason the run must stop. */
  const readGuard = (): { log: HookLogRecord[] } | { reason: string } => {
    const log = readHookLog(hookLog);
    if (log === null) return { reason: "the guard log could not be read" };
    if (log.some((row) => row.allow && !CODEX_WEB_NAMES.has(row.name))) return { reason: "the guard log holds a tool that is not allowed" };
    if (log.length === 0) return { reason: "the guard did not run" };
    return { log };
  };
  const item = (raw: Record<string, unknown>, started: boolean, progress: HopProgress, kill: () => void): void => {
    const row = raw.item;
    if (!isRecord(row)) return stop("an item that is not part of a research run", kill);
    const type = row.type;
    if (type === "agent_message") {
      if (!started && typeof row.text === "string" && row.text !== "") progress.lastText = row.text;
      return;
    }
    if (type === "reasoning") return;
    if (type === "error") {
      if (row.message !== CODEX_WEB_BYPASS_NOTICE) stop("an unexpected error from Codex", kill);
      return;
    }
    if (type === "web_search") {
      sawTool = true;
      const guard = readGuard();
      if ("reason" in guard) return stop(guard.reason, kill);
      const id = row.id;
      const allowed = typeof id === "string" && guard.log.some((entry) => entry.allow && entry.name === "webrun" && entry.id === id);
      const action = isRecord(row.action) ? row.action.type : undefined;
      if (!allowed || (!started && action !== "search")) return stop("a web call the guard did not allow", kill);
      if (started) return;
      if (progress.toolCalls.length < TOOL_CALLS_MAX) progress.toolCalls.push("web_search");
      if (Array.isArray(row.results)) {
        for (const result of row.results) {
          const address = isRecord(result) ? searchResultAddress(result.url) : undefined;
          if (address !== undefined) onAddress(address);
        }
      }
      return;
    }
    if (type === "mcp_tool_call") {
      sawTool = true;
      const tool = row.tool;
      if (row.server !== CODEX_WEB_SERVER || typeof tool !== "string" || !(CODEX_WEB_PLATFORM_TOOLS as readonly string[]).includes(tool)) {
        return stop("a tool call the guard did not allow", kill);
      }
      const guard = readGuard();
      if ("reason" in guard) return stop(guard.reason, kill);
      const ids = mcpItems.get(tool) ?? new Set<string>();
      mcpItems.set(tool, ids);
      const id = typeof row.id === "string" && row.id !== "" ? row.id : `#${ids.size}`;
      const first = !ids.has(id);
      ids.add(id);
      const allowedCount = guard.log.filter((entry) => entry.allow && entry.name === `mcp__${CODEX_WEB_SERVER}__${tool}`).length;
      if (ids.size > allowedCount) return stop("a tool call the guard did not allow", kill);
      if (first && progress.toolCalls.length < TOOL_CALLS_MAX) progress.toolCalls.push(toolCallLine(tool, row.arguments));
      return;
    }
    stop("an item that is not part of a research run", kill);
  };
  return {
    onEvent(raw, progress, kill) {
      try {
        if (!isRecord(raw) || stopReason !== undefined) return;
        if (raw.type === "item.started" || raw.type === "item.completed") item(raw, raw.type === "item.started", progress, kill);
        else if (raw.type === "turn.completed") completed = true;
        else if (raw.type === "turn.failed") {
          const err = raw.error;
          const message = isRecord(err) ? err.message : undefined;
          failed = `Codex: ${String(message ?? "the turn failed").slice(0, 500)}`;
        } else if (raw.type === "error" && raw.message !== CODEX_WEB_BYPASS_NOTICE) stop("an unexpected error from Codex", kill);
      } catch {
        // A stream line the reader cannot handle is not trusted.
        stop("an event that could not be read", kill);
      }
    },
    outcome(stderr) {
      if (stopReason === undefined) {
        const guard = readGuard();
        if ("reason" in guard && (sawTool || guard.reason !== "the guard did not run")) {
          stopReason = guard.reason;
          logCodexWebStopped(hopId, guard.reason);
        }
      }
      if (stopReason !== undefined) return { error: `The research run on Codex was stopped: ${stopReason}.` };
      if (failed !== undefined) return { error: failed };
      if (!completed) return { error: `Codex stopped without an answer.${safeTail(stderr)}` };
      // The run's own closing text is thrown away; the answer is the findings file.
      return { text: "" };
    },
    stopped: () => stopReason !== undefined,
  };
}
