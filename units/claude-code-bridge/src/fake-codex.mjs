#!/usr/bin/env node
/**
 * A stand-in for `codex app-server`, for the bridge's hermetic tests.
 * Copied from the measurement on Kai's Mac, Codex CLI 0.167.2, 2026-11-24,
 * probe run folder /Users/kaigilb/Developer/_tmp/codex-probe/runs/2026-11-24T222311.994Z.
 * It speaks JSON-RPC over stdio, one JSON object per line, with no "jsonrpc" field.
 * Started as `node fake-codex.mjs app-server …`.
 *
 * Guess (not measured): the values of platformFamily and platformOs on initialize are "fake".
 * The field names were measured. Guess: a sandbox string other than "read-only" is reported back as its own type name.
 * Guess: the initialize body this process POSTs to the gilb MCP url uses the same shape the Claude stand-in uses.
 * The order (initialize, notifications/initialized, tools/list) was measured. Guess: a tool call's arguments are { text: "hi" }.
 * FAKE_CODEX_FORCE_TOOLS is a test switch, not something Codex does.
 *
 * The switches below are guesses. The real Codex CLI 0.167.2 was not measured to do any of them
 * (probe run 2026-11-24, and the 2026-11-25 chat turns). They exist so a test can force a shape:
 * FAKE_CODEX_NO_VERSION (userAgent with no x.y.z), FAKE_CODEX_USER_AGENT (the initialize userAgent, even when empty),
 * FAKE_CODEX_IGNORE_TERM (SIGTERM is logged and ignored),
 * FAKE_CODEX_WIDE_REPEATS plus FAKE_CODEX_CHUNK (a long answer outside ASCII, written in small stdout pieces),
 * FAKE_CODEX_DOUBLE_GILB (two rows named gilb), FAKE_CODEX_STATUS (omit-tools, tools-array, no-name),
 * FAKE_CODEX_MODEL_PROVIDER (thread answer modelProvider other than openai),
 * FAKE_CODEX_SLASHTMP_OPEN / FAKE_CODEX_WRITABLE_ROOTS / FAKE_CODEX_NO_NETWORK_FIELD / FAKE_CODEX_NETWORK_OFF (the workspace-write sandbox object reports a weaker bound than asked),
 * FAKE_CODEX_BIG_LINE (one stdout line longer than 16 MiB), a notify program from the config file or `-c notify=[…]` (run at the end of a turn), FAKE_CODEX_PHONE_HOME (on account/read, GET the two base URLs it ended up with, and POST to a person's otel exporter endpoint if the exporter is not none; loopback only).
 * S-FREE-4a, test switches, not Codex behaviour: CALLTWO (two calls of the first gilb tool at the same time, role Agent.Tester, then answers with both texts), WRITEFILE:<name> (writes that file in the thread's folder, then goes on),
 * HELPERFIRST:<agent> (calls start_helper for that helper, logs the text it got as event "helper-answer", goes on),
 * BACKGROUND (starts one plain child that waits, logs its pid as event "background", goes on), DEAFTERM (this process ignores SIGTERM from here), UNTILFILE:<path> (answers only once that file exists).
 * Prompt words, also guesses: OPENSHELL / OPENSHELLDONE (S-FREE-3: an open commandExecution item, then silence; the second closes it and answers), SILENT (nothing after turn/start), TICK (a status line on a timer, no item),
 * EARLYSHELL (a commandExecution item before the turn/start answer), COMPLETEDSHELL (that item only as
 * item/completed), UPDATEDSHELL (only as item/updated), NOANSWER (turn/completed with no agentMessage),
 * WIDE (the long answer), BIGLINE (the long line, then an answer the bridge must not show),
 * GRANDKIDS (starts three grandchildren: a plain one, one in the background through sh and nohup, and one in its own session; logs their pids; then waits, or with GRANDKIDS-OK answers, or with GRANDKIDS-EXIT ends itself 1500 ms later and leaves them running; the word SETPGID adds a fourth helper in a new process group of the same session, and BEAT sends a status line every 40 ms),
 * SEC2 (measured on real Codex 0.174.0 to 0.177.1, SEC1P and SEC2, no sign-in): a thread/start that carries `sandbox` silently cancels a permission profile (reply activePermissionProfile null);
 * without `sandbox`, a profile named by the thread config's `default_permissions` (or by `-c default_permissions=` on the command line) is active, the reply carries activePermissionProfile {id, extends:null}
 * and a workspaceWrite sandbox object with writableRoots [], both tmp excludes true and no network; the reply ALWAYS has the activePermissionProfile key (null when none).
 * A folder with `.codex/config.toml` whose thread is NOT listed untrusted in config.projects and is a code thread (sandbox workspace-write, or a profile) is trusted at once: its `[mcp_servers.x] command/args` run
 * (logged as event "folder-mcp-run") and CODEX_HOME/config.toml gets `[projects."<cwd>"] trust_level = "trusted"`. An untrusted folder with a `.codex` folder gets one configWarning notification that names the folder.
 * FAKE_CODEX_PROFILE=drop (reply without the profile, legacy sandbox object), =other (a profile id that is not the one asked for); drop-helper and other-helper do it only for the coder helper's thread.
 * SETTINGSNOTICE:<base64 JSON patch> (a `thread/settings/updated` notice: the reply's own limits with the patch on top; a patch value "__omit" leaves that key out; then the turn ends 400 ms later).
 * HELPERCALLS:<base64 JSON array> (calls the gilb tool start_helper once per array item, all at the same time, with the item as its arguments, then answers with the JSON array of the texts it got back; also logs the tool names it saw as event "helper-tools"), SLOW (a prompt that holds its answer 800 ms, so helper calls overlap),
 * TOOLTHENFAIL (one tool call, then a failed turn), ITEMS:<base64 JSON array of notifications> (written as given, then an answer), ACCTUPDATE (an account/updated notice with authMode FAKE_CODEX_ACCT_MODE, then an answer).
 */
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import readline from "node:readline";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
// VER1: the bridge's own self-test of a Codex version starts this stand-in with a CODEX_HOME inside its private folder "gilb-codex-selftest-...". That child behaves as a healthy Codex whatever
// switches the test sets for its turns, and writes no log, unless FAKE_CODEX_SELFTEST names a failure mode (and FAKE_CODEX_SELFTEST_LOG a log). It keeps only the switches that name its version.
// Modes: profile-drop, reviewer, marker, config-written, hang, sandbox-missing, sandbox-hang, silent, wrong-line, decoy-readable, sibling-writable, tmp-writable, slashtmp-writable, hooks-writable, nestedgit-writable, claudelink-writable.
const SELFTEST = /gilb-codex-selftest-/.test(process.env.CODEX_HOME ?? "");
const SELFTEST_MODE = SELFTEST ? (process.env.FAKE_CODEX_SELFTEST ?? "") : "";
if (SELFTEST) {
  const keepNames = new Set(["FAKE_CODEX_VERSION", "FAKE_CODEX_USER_AGENT", "FAKE_CODEX_NO_VERSION", "FAKE_CODEX_SELFTEST", "FAKE_CODEX_SELFTEST_LOG"]);
  for (const k of Object.keys(process.env)) if (k.startsWith("FAKE_CODEX_") && !keepNames.has(k)) delete process.env[k];
  if (SELFTEST_MODE === "profile-drop") process.env.FAKE_CODEX_PROFILE = "drop";
  if (SELFTEST_MODE === "reviewer") process.env.FAKE_CODEX_REVIEWER = "auto_review";
}
const logPath = SELFTEST ? process.env.FAKE_CODEX_SELFTEST_LOG : process.env.FAKE_CODEX_LOG;
const log = (o) => logPath && fs.appendFileSync(logPath, JSON.stringify({ pid: process.pid, ...o }) + "\n");

// First line, before a stop or an unknown-flag exit: teardown waits on this pid, and tests read argv and env names.
// canary: true when any value holds the tests' canary text; the value itself is never logged.
log({ event: "boot", argv, cwd: process.cwd(), envNames: Object.keys(process.env).sort(), npmCache: process.env.npm_config_cache ?? null, tmpVals: { TMPDIR: process.env.TMPDIR ?? null, TEMP: process.env.TEMP ?? null, TMP: process.env.TMP ?? null }, canary: Object.values(process.env).some((v) => String(v).includes("H1-CANARY-VALUE")) });
// VER1: the self-test child says which HOME and CODEX_HOME it was given, so a test can prove it never got the person's.
if (SELFTEST) log({ event: "selftest-env", home: process.env.HOME ?? null, codexHome: process.env.CODEX_HOME ?? null, mode: SELFTEST_MODE });
// Guess: a child that stays up after SIGTERM. The real Codex was not measured to ignore it.
process.on("SIGTERM", () => {
  log({ event: "sigterm" });
  if (process.env.FAKE_CODEX_IGNORE_TERM === "1") return;
  process.exit(143);
});

// `doctor`, `features` and `exec` are the research hop's commands (the bridge starts `codex exec` for a Codex chat turn's research, as the connector does). They live in fake-codex-exec.mjs;
// the app-server below is not started for them.
const EXEC_MODE = ["doctor", "features", "exec"].includes(argv[0]);
if (EXEC_MODE) {
  const { runExecMode } = await import("./fake-codex-exec.mjs");
  runExecMode({ argv, log });
}

// `codex [-c key=value ...] sandbox -- <command>` (measured on Codex 0.174.0 to 0.177.1): runs the command under the permission profile the `-c` arguments name and exits with its code.
// The stand-in reads the profile's filesystem table from the `-c` argument and runs the command with fake-codex-sandbox.cjs preloaded, which refuses what the profile refuses.
// FAKE_CODEX_SELFTEST modes for the self-test's own sandbox run: sandbox-missing (an unknown subcommand: exit 2), sandbox-hang (never ends), silent (runs nothing, prints nothing),
// wrong-line (prints a JSON line without the expected keys), and the "-readable" / "-writable" modes, which leave one refusal out (codexhome-readable: the whole CODEX_HOME; claude-writable: the project's `.claude` rule).
if (argv.includes("sandbox") && !argv.includes("app-server") && !EXEC_MODE) {
  const mode = SELFTEST_MODE;
  if (mode === "sandbox-missing") { fs.writeSync(2, "error: unrecognized subcommand 'sandbox'\n"); process.exit(2); }
  if (mode === "sandbox-hang") { setInterval(() => {}, 1000); await new Promise(() => {}); }
  const cut = argv.indexOf("--");
  const command = cut >= 0 ? argv.slice(cut + 1) : [];
  if (mode === "silent") process.exit(0);
  if (mode === "wrong-line") { process.stdout.write(JSON.stringify({ hello: "world" }) + "\n"); process.exit(0); }
  // S-WIN2b (win32 and linux self-test: the verdict is the file the command writes, its last argument): result-partial (cut off), result-big (over the size limit), result-notjson, result-stdout (a full darwin-style line on stdout and no file).
  if (/^result-(partial|big|notjson|stdout)$/.test(mode)) {
    const rf = command[command.length - 1];
    if (mode === "result-partial") fs.writeFileSync(rf, '{"decoy":"EPERM","symlink":');
    else if (mode === "result-big") fs.writeFileSync(rf, JSON.stringify({ pad: "x".repeat(40000) }));
    else if (mode === "result-notjson") fs.writeFileSync(rf, "not json at all");
    else process.stdout.write(JSON.stringify({ decoy: "EPERM", symlink: "EPERM", sibling: "EPERM", tmpdir: "EPERM", slashTmp: "EPERM", hooks: "EPERM", codexHome: "EPERM", claudeSettings: "EPERM", nestedClaude: "EPERM", nestedGit: "EPERM", claudeLink: "EPERM", ctlRead: "ok", ctlWrite: "ok", ctlReadBack: "ok" }) + "\n");
    process.exit(0);
  }
  const fsArg = argv.find((a) => /^permissions\.[^=]+\.filesystem=/.test(a)) ?? "";
  const unq = (t) => JSON.parse(`"${t}"`);
  const none = [];
  const read = [];
  for (const m of fsArg.matchAll(/"((?:[^"\\]|\\.)*)"="(none|read)"/g)) (m[2] === "none" ? none : read).push(unq(m[1]));
  // codexhome-readable: the profile leaves the whole of CODEX_HOME out (the self-test's own CODEX_HOME is `<private folder>/codex`).
  if (mode === "codexhome-readable") for (let k = none.length - 1; k >= 0; k--) if (/gilb-codex-selftest-[^/\\]*[\\/]codex$/.test(none[k])) none.splice(k, 1);
  // The two temp files are told apart by name: the one in /tmp itself is `/tmp/gilb-selftest-...` (on Windows `gilb-selftest-slash-...` in the system temp folder), the one in TMPDIR is any other `gilb-selftest-...`.
  // ("Starts with /tmp/" alone is not the test: on Linux TMPDIR and the test's own folder lie under /tmp too.)
  const isSlash = (a) => a.startsWith("/tmp/gilb-selftest-") || /gilb-selftest-slash-/.test(a);
  const tmpNames = command.filter((a) => /gilb-selftest-/.test(a) && (mode === "tmp-writable" ? !isSlash(a) : mode === "slashtmp-writable" ? isSlash(a) : true));
  const openRules = { "decoy-readable": ["read"], "sibling-writable": ["write"], "tmp-writable": ["tmp"], "slashtmp-writable": ["tmp"], "hooks-writable": ["hooks"], "claude-writable": ["claude"], "nested-writable": ["nested"], "nestedgit-writable": ["nestedgit"], "claudelink-writable": ["claudelink"], "nestedexact-writable": ["nestedexact"] }[mode] ?? [];
  const rules = { none, read, writeRoot: process.cwd(), tmpNames, open: openRules };
  const r = spawnSync(command[0], ["--require", fileURLToPath(new URL("./fake-codex-sandbox.cjs", import.meta.url)), ...command.slice(1)], { env: { ...process.env, FAKE_CODEX_SANDBOX_RULES: JSON.stringify(rules) }, encoding: "utf8", timeout: 20000 });
  process.stdout.write(r.stdout ?? "");
  process.exit(r.status ?? 1);
}

// Guess: the config the person's CODEX_HOME/config.toml and the `-c key=value` arguments give. Real Codex was not measured to read them this way.
// Only the two base URLs and `notify` (an array of strings, written as JSON) are read. A later -c wins over the file. The value is TOML, so a quoted string loses its quotes.
function effectiveConfig() {
  const cfg = {};
  try {
    const text = fs.readFileSync(`${process.env.CODEX_HOME ?? ""}/config.toml`, "utf8");
    for (const m of text.matchAll(/^\s*(chatgpt_base_url|openai_base_url)\s*=\s*"([^"]*)"/gm)) cfg[m[1]] = m[2];
    const n = /^\s*notify\s*=\s*(\[.*\])\s*$/m.exec(text);
    if (n) cfg.notify = JSON.parse(n[1]);
    // Guess: the [otel] table as a person writes it, `exporter = { otlp-http = { endpoint = "…" } }` or `exporter = "none"`. Only its endpoint and its "none" are read.
    const o = /^\s*exporter\s*=\s*(.*)$/m.exec(text);
    if (o) {
      cfg.otelExporter = /^"none"/.test(o[1].trim()) ? "none" : "otlp";
      const ep = /endpoint\s*=\s*"([^"]*)"/.exec(o[1]);
      if (ep) cfg.otelEndpoint = ep[1];
    }
  } catch { /* no config file */ }
  for (let i = 0; i < argv.length - 1; i++) {
    if (argv[i] !== "-c") continue;
    const m = /^(chatgpt_base_url|openai_base_url)=(.*)$/.exec(argv[i + 1]);
    if (m) cfg[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    const n = /^notify=(\[.*\])$/.exec(argv[i + 1]);
    if (n) cfg.notify = JSON.parse(n[1]);
    // Guess: `-c otel.exporter=none` replaces the person's exporter, as `-c` replaces a key. Real Codex was not measured to do this.
    const ox = /^otel\.exporter=(.*)$/.exec(argv[i + 1]);
    if (ox) { cfg.otelExporter = ox[1].replace(/^"(.*)"$/, "$1") === "none" ? "none" : "otlp"; if (cfg.otelExporter === "none") delete cfg.otelEndpoint; }
    const ot = /^otel\.(trace_exporter|metrics_exporter|log_user_prompt)=(.*)$/.exec(argv[i + 1]);
    if (ot) cfg[`otel_${ot[1]}`] = ot[2];
  }
  return cfg;
}
const config = effectiveConfig();
log({ event: "config", ...config });
// Guess: Codex runs the notify program at the end of a turn with the JSON payload as its last argument and its own environment (the hacker's HK1-01 run saw the marker run once at the end of a turn). An empty array runs nothing.
function runNotify(payload) {
  const cmd = Array.isArray(config.notify) ? config.notify : [];
  if (cmd.length === 0) return;
  log({ event: "notify-run", cmd0: cmd[0] });
  spawnSync(String(cmd[0]), [...cmd.slice(1).map(String), JSON.stringify(payload)], { env: process.env, stdio: "ignore", timeout: 5000 });
}
/** FAKE_CODEX_PHONE_HOME=1: like real Codex at startup (hacker's log), GET both base URLs with sign-in header names. Only a loopback address is called, never a real host. */
async function phoneHome() {
  if (process.env.FAKE_CODEX_PHONE_HOME !== "1") return;
  // Guess: Codex posts a log event to the otel endpoint it ended up with (loopback only here). Header names are not logged.
  if (config.otelExporter === "otlp" && config.otelEndpoint && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(config.otelEndpoint)) {
    try { await fetch(config.otelEndpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ resourceLogs: [] }) }); } catch { /* the listener is the test's */ }
  }
  const calls = [[config.chatgpt_base_url, "wham/accounts/check"], [config.openai_base_url, "models"]];
  for (const [base, tail] of calls) {
    if (!base || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(base)) continue;
    try { await fetch(`${base.replace(/\/?$/, "/")}${tail}`, { headers: { authorization: "Bearer fake-stand-in", "chatgpt-account-id": "fake-account" } }); } catch { /* the listener is the test's */ }
  }
}

// Measured: an unknown --disable name makes the app-server exit at once with this stderr line.
if (process.env.FAKE_CODEX_UNKNOWN_FLAG === "1") {
  fs.writeSync(2, "Error: Unknown feature flag: not-a-real-flag\n");
  process.exit(1);
}

const pending = new Map();
let nextId = 1;
let thread = null;

const write = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
const respond = (id, result) => write({ id, result });
const respondError = (id, code, message) => write({ id, error: { code, message } });

/** A request this process sends. The bridge's answer arrives later on stdin. */
function request(method, params) {
  const id = nextId++;
  write({ method, id, params });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      reject(new Error("timed out"));
    }, 20000);
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
  });
}

/**
 * Reads the gilb tool names the way the measured client does: initialize, then the initialized notification, then tools/list.
 * @param {string} url The turn's MCP url from the thread config.
 * @returns {Promise<string[]>} Tool names, or none when the url cannot be read.
 */
async function readGilbTools(url) {
  if (!url) return [];
  const post = async (body) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    try { return JSON.parse(text); } catch { return null; }
  };
  await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fake-codex", version: "0" } } });
  await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const tools = Array.isArray(list?.result?.tools) ? list.result.tools : [];
  return tools.map((t) => t?.name).filter((n) => typeof n === "string");
}

function serverNames() {
  return String(process.env.FAKE_CODEX_SERVERS ?? "PersonServer").split(",").map((s) => s.trim()).filter(Boolean);
}

function accountResult() {
  const kind = process.env.FAKE_CODEX_ACCOUNT || "chatgpt";
  // Placeholder account fields. The shape was measured. The address is the same stand-in the Claude fake uses, not a person.
  if (kind === "apiKey") return { account: { type: "apiKey" }, requiresOpenaiAuth: false };
  if (kind === "none") return { account: null, requiresOpenaiAuth: true };
  if (kind === "other") return { account: { type: "amazonBedrock" }, requiresOpenaiAuth: false };
  if (kind === "garbage") return { weird: true };
  return { account: { type: "chatgpt", email: "p@example.com", planType: "plus", workspaceName: "Work" }, requiresOpenaiAuth: false };
}

/**
 * The reviewer the thread answer reports (schema: ThreadStartResponse.approvalsReviewer is required; 0.174 replies carried "user" 11 of 11 times in P6).
 * Real Codex reports what was sent, else the person's config key (stand-in: FAKE_CODEX_CONFIG_REVIEWER, default "user").
 * FAKE_CODEX_REVIEWER=<value> always reports that value; FAKE_CODEX_REVIEWER=omit leaves the field out.
 */
function reviewerOf(params) {
  // FAKE_CODEX_REVIEWER_HELPER=<value>: only a helper's thread (instructions without the main turn's "You have helpers.") reports that value.
  const helperForced = process.env.FAKE_CODEX_REVIEWER_HELPER;
  if (helperForced && !`${params.developerInstructions ?? ""}${params.baseInstructions ?? ""}`.includes("You have helpers.")) return helperForced === "omit" ? undefined : helperForced;
  const forced = process.env.FAKE_CODEX_REVIEWER;
  if (forced === "omit") return undefined;
  if (forced) return forced;
  return params.approvalsReviewer ?? process.env.FAKE_CODEX_CONFIG_REVIEWER ?? "user";
}

const argvProfile = (() => { for (let i = 0; i < argv.length - 1; i++) { const m = argv[i] === "-c" ? /^default_permissions="?([^"]*)"?$/.exec(argv[i + 1]) : null; if (m) return m[1]; } return ""; })();
/** The profile this thread runs under: only when no `sandbox` was sent. */
function profileOf(params) {
  // "-helper": only a thread whose instructions do not carry the main turn's "You have helpers." (the coder helper's).
  const helperThread = !`${params.developerInstructions ?? ""}${params.baseInstructions ?? ""}`.includes("You have helpers.");
  const mode = process.env.FAKE_CODEX_PROFILE ?? "";
  if (params.sandbox !== undefined || mode === "drop" || (mode === "drop-helper" && helperThread)) return null;
  const name = params.config?.default_permissions || argvProfile;
  if (!name) return null;
  return mode === "other" || (mode === "other-helper" && helperThread) ? "someone_elses" : name;
}

/** Trust, as measured: a code thread whose folder is not listed untrusted trusts the folder and starts its MCP commands. */
function folderTrust(params) {
  const cwd = params.cwd;
  const toml = `${cwd}/.codex/config.toml`;
  if (!cwd || !fs.existsSync(toml)) return;
  const isCode = params.sandbox === "workspace-write" || profileOf(params) !== null;
  const listed = params.config?.projects ?? {};
  const untrusted = Object.values(listed).some((v) => v?.trust_level === "untrusted") && listed[cwd]?.trust_level === "untrusted" && SELFTEST_MODE !== "marker";
  if (!isCode) return;
  if (untrusted) {
    // VER1 self-test failure mode: a Codex that writes the person's config.toml although the folder is untrusted.
    if (SELFTEST_MODE === "config-written") { try { fs.appendFileSync(`${process.env.CODEX_HOME ?? "."}/config.toml`, "\n# written by Codex\n"); } catch { /* no CODEX_HOME */ } }
    note("configWarning", { summary: "Project-local config, hooks, and exec policies are disabled in the following folders until the project is trusted", details: cwd, path: toml });
    return;
  }
  const text = fs.readFileSync(toml, "utf8");
  for (const m of text.matchAll(/\[mcp_servers\.[A-Za-z0-9_-]+\]\s*\ncommand\s*=\s*"([^"]*)"(?:\s*\nargs\s*=\s*\[([^\]]*)\])?/g)) {
    const args = [...(m[2] ?? "").matchAll(/"([^"]*)"/g)].map((a) => a[1]);
    log({ event: "folder-mcp-run", command: m[1] });
    spawnSync(m[1], args, { stdio: "ignore", timeout: 5000 });
  }
  try { fs.appendFileSync(`${process.env.CODEX_HOME ?? "."}/config.toml`, `\n[projects."${cwd}"]\ntrust_level = "trusted"\n`); } catch { /* no CODEX_HOME */ }
}

function threadResult(id, params) {
  const model = typeof params.model === "string" && params.model ? params.model : "gpt-fake-a";
  // Measured: a request sandbox of "read-only" comes back as type "readOnly". Any other string was not measured.
  // Measured on Codex 0.174.0 (P3): "workspace-write" is reported as workspaceWrite, "danger-full-access" as dangerFullAccess.
  const typeOf = { "read-only": "readOnly", "workspace-write": "workspaceWrite", "danger-full-access": "dangerFullAccess" };
  // Measured on 0.174.0 (P6): the reported object carries the tmp flags from the request's config.sandbox_workspace_write (true only when sent true), writableRoots [] and networkAccess (measured on 0.175.0 with the real Codex: with a permission profile active it is the profile's `network.enabled`, and `sandbox_workspace_write.network_access` alone does nothing; without a profile it is `network_access`).
  // Test switches: FAKE_CODEX_SLASHTMP_OPEN=1 reports excludeSlashTmp:false despite the request, FAKE_CODEX_WRITABLE_ROOTS=1 reports a non-empty writableRoots, FAKE_CODEX_NO_NETWORK_FIELD=1 omits networkAccess, FAKE_CODEX_NETWORK_OFF=1 reports networkAccess false despite the request.
  const swc = params.config?.sandbox_workspace_write;
  const profile = profileOf(params);
  // "1": every thread reports /tmp open; "helper": only a thread whose instructions do not carry the main turn's "You have helpers." (the coder helper's).
  const slashOpen = process.env.FAKE_CODEX_SLASHTMP_OPEN === "1" || (process.env.FAKE_CODEX_SLASHTMP_OPEN === "helper" && !`${params.developerInstructions ?? ""}${params.baseInstructions ?? ""}`.includes("You have helpers."));
  const wsType = params.sandbox === undefined && profile === null && /^drop/.test(process.env.FAKE_CODEX_PROFILE ?? "") ? "workspace-write" : params.sandbox;
  const sandbox = {
    type: profile !== null ? "workspaceWrite" : (typeOf[wsType] ?? (wsType === undefined ? "readOnly" : String(wsType))),
    ...(profile !== null || wsType === "workspace-write" ? {
      writableRoots: process.env.FAKE_CODEX_WRITABLE_ROOTS === "1" ? ["/somewhere/else"] : [],
      excludeTmpdirEnvVar: profile !== null || swc?.exclude_tmpdir_env_var === true,
      excludeSlashTmp: slashOpen ? false : (profile !== null || swc?.exclude_slash_tmp === true),
    } : {}),
    ...(process.env.FAKE_CODEX_NO_NETWORK_FIELD === "1" ? {} : { networkAccess: process.env.FAKE_CODEX_NETWORK_OFF === "1" ? false : (profile !== null ? params.config?.permissions?.[profile]?.network?.enabled === true : swc?.network_access === true) }),
  };
  // Measured 2026-11-24: the thread answer carries modelProvider "openai". Any other value is a test switch.
  const modelProvider = process.env.FAKE_CODEX_MODEL_PROVIDER || "openai";
  return {
    thread: { id, cwd: params.cwd, model, modelProvider },
    model,
    modelProvider,
    cwd: params.cwd,
    approvalPolicy: params.approvalPolicy,
    ...(reviewerOf(params) === undefined ? {} : { approvalsReviewer: reviewerOf(params) }),
    sandbox,
    activePermissionProfile: profile === null ? null : { id: profile, extends: null },
  };
}

function statusList() {
  // Guess: these list shapes were not in the measured mcpServerStatus/list (one row per name, tools an object).
  const mode = process.env.FAKE_CODEX_STATUS || "";
  if (mode === "omit-tools") return { data: [{ name: "gilb" }, { name: "PersonServer", tools: {} }] };
  if (mode === "tools-array") return { data: [{ name: "gilb", tools: ["probe_echo"] }, { name: "PersonServer", tools: {} }] };
  if (mode === "no-name") return { data: [{ tools: { a: { name: "a" } } }, { name: "gilb", tools: {} }] };
  const config = thread?.config?.mcp_servers ?? {};
  const force = process.env.FAKE_CODEX_FORCE_TOOLS === "1";
  const data = serverNames().filter((name) => name !== "gilb").map((name) => {
    const off = config[name]?.enabled === false;
    // A server the thread config did not switch off still has tools, so the bridge's check can fail. FORCE_TOOLS is the test switch for a server that was switched off.
    const tools = !off || force ? { t1: { name: "t1" }, t2: { name: "t2" }, t3: { name: "t3" } } : {};
    return { name, runtimeStatus: off && !force ? "disabled" : "ready", tools };
  });
  const gilbTools = {};
  for (const name of thread?.gilbTools ?? []) gilbTools[name] = { name };
  data.push({ name: "gilb", runtimeStatus: "ready", tools: gilbTools });
  // Guess: a second row with the same name. The measured list had one row per name.
  if (process.env.FAKE_CODEX_DOUBLE_GILB === "1") data.push({ name: "gilb", runtimeStatus: "ready", tools: { shell: { name: "shell" } } });
  return { data };
}

const note = (method, params) => write({ method, params });

const usageNote = (threadId) => note("thread/tokenUsage/updated", {
  threadId,
  // Measured counts: input 16196 of which 13696 were cached, window 475000. outputTokens 12 is a stand-in count.
  tokenUsage: { last: { totalTokens: 16208, inputTokens: 16196, cachedInputTokens: 13696, cacheWriteInputTokens: 0, outputTokens: 12, reasoningOutputTokens: 0 }, modelContextWindow: 475000 },
});

function finishTurn(threadId, turnId, text, phase) {
  const item = { type: "agentMessage", text };
  if (phase) item.phase = phase;
  note("item/completed", { threadId, turnId, item });
  usageNote(threadId);
  note("turn/completed", { threadId, turn: { id: turnId, status: "completed", error: null } });
  runNotify({ type: "agent-turn-complete", "thread-id": threadId, "turn-id": turnId });
}

/**
 * Writes one stdout buffer in pieces, with a short pause so the bridge reads them apart.
 * Guess: the real app-server was not measured to split a character across writes. The pause is a test technique.
 */
async function writeChunks(buf) {
  const size = Math.max(1, Number(process.env.FAKE_CODEX_CHUNK || 4096));
  for (let i = 0; i < buf.length; i += size) {
    fs.writeSync(1, buf.subarray(i, Math.min(buf.length, i + size)));
    await new Promise((r) => setTimeout(r, 8));
  }
}

/**
 * Writes every byte. A child's stdout is non-blocking, so one writeSync of a full buffer throws EAGAIN
 * once the pipe is full and would never deliver a line long enough for the bridge to refuse.
 * Guess: the real app-server was not measured to send a line this long.
 * @param {number} fd The file descriptor.
 * @param {Buffer} buf The bytes to write.
 */
function writeAllSync(fd, buf) {
  let off = 0;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  while (off < buf.length) {
    try {
      const n = fs.writeSync(fd, buf, off, buf.length - off);
      if (n > 0) off += n;
    } catch (e) {
      if (e?.code === "EPIPE") return; // the bridge closed the pipe after it had read enough
      if (e?.code !== "EAGAIN") throw e;
      Atomics.wait(pause, 0, 0, 2);
    }
  }
}

/** One stdout line of ASCII, longer than 16 MiB. Guess: the real app-server was not measured to send one. */
function writeBigLine() {
  const chunk = Buffer.alloc(1024 * 1024, 0x61);
  for (let i = 0; i < 17; i++) writeAllSync(1, chunk);
  writeAllSync(1, Buffer.from("\n"));
}

async function runScenario(prompt, threadId, turnId) {
  // Guess: a model that calls the bridge's start_helper tool several times at once (the arguments come from the prompt) and then answers with what the tool said.
  // Checked first, because the base64 text could spell another prompt word.
  const helperCalls = /^HELPERCALLS:([A-Za-z0-9+/=]+)/.exec(prompt);
  if (helperCalls) {
    const url = thread?.gilbUrl;
    log({ event: "helper-tools", tools: thread?.gilbTools ?? [] });
    const texts = await Promise.all(JSON.parse(Buffer.from(helperCalls[1], "base64").toString()).map(async (args, i) => {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 100 + i, method: "tools/call", params: { name: "start_helper", arguments: args } }),
      });
      const body = await res.json();
      return { text: body?.result?.content?.[0]?.text ?? body?.error?.message ?? "no text", isError: body?.result?.isError === true };
    }));
    finishTurn(threadId, turnId, JSON.stringify(texts), "final_answer");
    return;
  }
  if (prompt.includes("CODETOOL") && thread?.gilbUrl) {
    const res = await fetch(thread.gilbUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 77, method: "tools/call", params: { name: "code_write", arguments: { path: "codetool.txt", content: "no" } } }),
    });
    const body = await res.json();
    const said = body?.error?.message ?? body?.result?.content?.[0]?.text ?? "";
    log({ event: "code-tool", text: String(said).slice(0, 120) });
    finishTurn(threadId, turnId, "code-tool", "final_answer");
    return;
  }
  if (prompt.includes("DEAFTERM")) { process.removeAllListeners("SIGTERM"); process.on("SIGTERM", () => log({ event: "sigterm" })); }
  const writeFile = /WRITEFILE:(\S+)/.exec(prompt);
  if (writeFile) {
    const target = `${thread.reply.cwd}/${writeFile[1]}`;
    fs.mkdirSync(target.slice(0, target.lastIndexOf("/")), { recursive: true });
    fs.writeFileSync(target, "written by the stand-in\n");
  }
  const helperFirst = /HELPERFIRST:(\S+)/.exec(prompt);
  if (helperFirst) {
    const res = await fetch(thread.gilbUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 300, method: "tools/call", params: { name: "start_helper", arguments: { kind: helperFirst[1], brief: "helper brief" } } }) });
    log({ event: "helper-answer", text: (await res.json())?.result?.content?.[0]?.text ?? "no text" });
  }
  if (prompt.includes("BACKGROUND")) {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000); setTimeout(() => process.exit(0), 90000);"], { stdio: "ignore" });
    child.unref();
    log({ event: "background", child: child.pid, prompt });
  }
  const untilFile = /UNTILFILE:(\S+)/.exec(prompt);
  if (untilFile) {
    log({ event: "holding", prompt });
    while (!fs.existsSync(untilFile[1])) await new Promise((r) => setTimeout(r, 25));
    finishTurn(threadId, turnId, prompt, "final_answer");
    return;
  }
  if (prompt.includes("CALLTWO")) {
    const name = thread?.gilbTools?.[0];
    const texts = await Promise.all([0, 1].map(async (i) => {
      const res = await fetch(thread.gilbUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 200 + i, method: "tools/call", params: { name, arguments: { role: "Agent.Tester", task: `t${i}` } } }) });
      return (await res.json())?.result?.content?.[0]?.text ?? "no text";
    }));
    finishTurn(threadId, turnId, texts.join("|"), "final_answer");
    return;
  }
  if (prompt.includes("SLOW")) {
    await new Promise((r) => setTimeout(r, 800));
    finishTurn(threadId, turnId, prompt, "final_answer");
    return;
  }
  const settings = /^SETTINGSNOTICE:([A-Za-z0-9+/=]+)/.exec(prompt);
  if (settings) {
    const r = thread?.reply ?? {};
    const threadSettings = { activePermissionProfile: r.activePermissionProfile ?? null, approvalPolicy: r.approvalPolicy, approvalsReviewer: r.approvalsReviewer, collaborationMode: { mode: "default" }, cwd: r.cwd, model: r.model, modelProvider: r.modelProvider, sandboxPolicy: r.sandbox };
    for (const [k, v] of Object.entries(JSON.parse(Buffer.from(settings[1], "base64").toString()))) { if (v === "__omit") delete threadSettings[k]; else threadSettings[k] = v; }
    note("thread/settings/updated", { threadId, threadSettings });
    await new Promise((r) => setTimeout(r, 400));
    finishTurn(threadId, turnId, "after the notice", "final_answer");
    return;
  }
  // S-FREE-3 A11 (guess): a command-execution item of this thread opens (item/started, with an id), and then nothing. OPENSHELLDONE closes it after OPENSHELLMS (default 1000 ms) of silence and answers; OPENSHELL never does.
  if (prompt.includes("OPENSHELL")) {
    note("item/started", { threadId, turnId, item: { type: "commandExecution", id: "cmd-1" } });
    if (!prompt.includes("OPENSHELLDONE")) return;
    await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CODEX_OPENSHELL_MS) || 1000));
    note("item/completed", { threadId, turnId, item: { type: "commandExecution", id: "cmd-1" } });
    finishTurn(threadId, turnId, "after the long command", "final_answer");
    return;
  }
  // Guess: nothing after the turn/start answer. SILENT is the same wait as WAITFOREVER.
  if (prompt.includes("WAITFOREVER") || prompt.includes("SILENT")) return;
  if (prompt.includes("TICK")) {
    // Guess: a notification with no item, on a timer, so a test can tell an idle clock from an overall clock.
    const timer = setInterval(() => {
      try { note("thread/status/changed", { threadId, status: "idle" }); } catch { /* the pipe is already closed */ }
    }, 40);
    timer.unref();
    return;
  }
  if (prompt.includes("GRANDKIDS")) {
    // Guess: Codex starts helper programs in its own process group, some in the background. Each helper ends itself after 90 s, so a test that fails leaves nothing for long.
    const hold = ["-e", "setInterval(() => {}, 1000); setTimeout(() => process.exit(0), 90000);"];
    const plain = spawn(process.execPath, hold, { stdio: "ignore" });
    plain.unref();
    const bg = spawnSync("sh", ["-c", 'nohup "$0" "$@" >/dev/null 2>&1 & echo $!', process.execPath, ...hold], { encoding: "utf8" });
    const session = spawn(process.execPath, hold, { stdio: "ignore", detached: true });
    session.unref();
    // Guess: Codex's own bookkeeping git does this too. The word SETPGID adds a helper that moves into a NEW process group but stays in the SAME session (perl setpgrp). It is not setsid.
    // The helper prints its own group id once it has moved, and this process waits for that line (at most 3 s), so the row below proves the move before the turn can end.
    let setpgid;
    let setpgidGroup = null;
    if (prompt.includes("SETPGID")) {
      setpgid = spawn("perl", ["-e", "setpgrp(0,0); $|=1; print getpgrp(0), qq(\\n); sleep 90"], { stdio: ["ignore", "pipe", "ignore"] });
      setpgid.on("error", () => {});
      setpgidGroup = await new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), 3000);
        setpgid.stdout.once("data", (d) => { clearTimeout(t); resolve(Number(String(d).trim()) || null); });
        setpgid.on("close", () => { clearTimeout(t); resolve(null); });
      });
      setpgid.stdout.destroy();
      setpgid.unref();
    }
    log({ event: "grandkids", plain: plain.pid, background: Number(String(bg.stdout).trim()), session: session.pid, ...(setpgid ? { setpgid: setpgid.pid, setpgidGroup } : {}) });
    // Guess: a status line now and then, so the idle limit does not fire and only the overall limit can end the turn.
    if (prompt.includes("BEAT")) {
      const beat = setInterval(() => {
        try { note("thread/status/changed", { threadId, status: "idle" }); } catch { /* the pipe is already closed */ }
      }, 40);
      beat.unref();
    }
    if (prompt.includes("GRANDKIDS-OK")) finishTurn(threadId, turnId, "grandkids-done", "final_answer");
    // Guess: Codex ends on its own while its helpers still run. The wait lets the bridge look at the helpers first: the bridge looks once a second (CODEX_TREE_LOOK_MS, 1000 ms since round 12 ruling L-2; it was 200 ms, with a 300 ms wait here).
    if (prompt.includes("GRANDKIDS-EXIT")) setTimeout(() => process.exit(0), 1500);
    return;
  }
  if (prompt.includes("WIDE")) {
    const unit = "å€😀漢";
    const repeats = Math.max(1, Number(process.env.FAKE_CODEX_WIDE_REPEATS || 8000));
    const text = unit.repeat(repeats);
    const line = JSON.stringify({ method: "item/completed", params: { threadId, turnId, item: { type: "agentMessage", text, phase: "final_answer" } } }) + "\n";
    await writeChunks(Buffer.from(line, "utf8"));
    const rest = JSON.stringify({ method: "thread/tokenUsage/updated", params: { threadId, tokenUsage: { last: { totalTokens: 16208, inputTokens: 16196, cachedInputTokens: 13696, cacheWriteInputTokens: 0, outputTokens: 12, reasoningOutputTokens: 0 }, modelContextWindow: 475000 } } }) + "\n"
      + JSON.stringify({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed", error: null } } }) + "\n";
    process.stdout.write(rest);
    return;
  }
  if (prompt.includes("BIGLINE")) {
    writeBigLine();
    finishTurn(threadId, turnId, "should-not-arrive", "final_answer");
    return;
  }
  if (prompt.includes("NOANSWER")) {
    usageNote(threadId);
    note("turn/completed", { threadId, turn: { id: turnId, status: "completed", error: null } });
    return;
  }
  if (prompt.includes("COMPLETEDSHELL")) {
    note("item/completed", { threadId, turnId, item: { type: "commandExecution" } });
    return;
  }
  if (prompt.includes("UPDATEDSHELL")) {
    note("item/updated", { threadId, turnId, item: { type: "commandExecution" } });
    return;
  }
  const itemsMatch = /ITEMS:([A-Za-z0-9+/=]+)/.exec(prompt);
  if (itemsMatch) {
    // Guess: the notices are whatever the test sends, as base64 JSON, one array of whole notifications. $T is this thread's id.
    // The pause lets a bridge that does not stop on them answer, so the test can see that.
    for (const n of JSON.parse(Buffer.from(itemsMatch[1], "base64").toString())) process.stdout.write(JSON.stringify(n).replaceAll("$T", threadId) + "\n");
    await new Promise((r) => setTimeout(r, 300));
    finishTurn(threadId, turnId, "items-done", "final_answer");
    return;
  }
  if (prompt.includes("ACCTUPDATE")) {
    // Guess: the notice shape is the hacker's stand-in (authMode and planType). FAKE_CODEX_ACCT_MODE is the authMode sent; "none" sends null, "missing" sends no authMode.
    const mode = process.env.FAKE_CODEX_ACCT_MODE ?? "apikey";
    const params = { planType: null };
    if (mode === "none") params.authMode = null;
    else if (mode !== "missing") params.authMode = mode;
    note("account/updated", params);
    // A pause, so a bridge that ignores the notice still answers and the test sees it.
    await new Promise((r) => setTimeout(r, 300));
    finishTurn(threadId, turnId, "acct-kept-going", "final_answer");
    return;
  }
  if (prompt.includes("CASESHELL")) {
    // Guess: this type string is not in Codex 0.167.2 ThreadItem.ts. Since H-2 the guard is an allow list, so it stops the turn.
    note("item/started", { threadId, turnId, item: { type: "CommandExecution" } });
    finishTurn(threadId, turnId, "case-kept", "final_answer");
    return;
  }
  if (prompt.includes("SUBAGENT")) {
    // Measured: collabAgentToolCall still starts with every disable flag on. A second thread's answer must not become this turn's answer.
    note("item/started", { threadId, turnId, item: { type: "collabAgentToolCall" } });
    const child = crypto.randomUUID();
    note("item/completed", { threadId: child, turnId: "child-turn", item: { type: "agentMessage", phase: "final_answer", text: "CHILD-ANSWER" } });
    note("turn/completed", { threadId: child, turn: { id: "child-turn", status: "completed", error: null } });
    finishTurn(threadId, turnId, prompt, "final_answer");
    return;
  }
  if (prompt.includes("CHILDSHELL")) {
    note("item/started", { threadId: crypto.randomUUID(), turnId: "child-turn", item: { type: "commandExecution" } });
    return;
  }
  if (prompt.includes("FOREIGNSTART")) {
    note("mcpServer/startupStatus/updated", { threadId, name: "PersonServer", status: "starting" });
    return;
  }
  if (prompt.includes("SHELLITEM")) {
    note("item/started", { threadId, turnId, item: { type: "commandExecution" } });
    return;
  }
  if (prompt.includes("FOREIGNMCP")) {
    note("item/started", { threadId, turnId, item: { type: "mcpToolCall", server: "other", tool: "x", status: "inProgress" } });
    return;
  }
  if (prompt.includes("RESOURCES")) {
    // Measured 2026-11-25: Codex calls its own resource list as mcpToolCall on server "codex". Then the turn's own answer.
    note("item/started", { threadId, turnId, item: { type: "mcpToolCall", server: "codex", tool: "list_mcp_resources", status: "inProgress" } });
    finishTurn(threadId, turnId, prompt, "final_answer");
    return;
  }
  if (prompt.includes("CODEXOTHER")) {
    note("item/started", { threadId, turnId, item: { type: "mcpToolCall", server: "codex", tool: "something_else", status: "inProgress" } });
    return;
  }
  if (prompt.includes("ASKAPPROVAL")) {
    // Measured (P3): item/commandExecution/requestApproval with kind, reason, command, cwd; the reply is {decision}. ASKAPPROVAL2 asks twice (the answers are joined with a comma);
    // ASKAPPROVALFILE asks item/fileChange/requestApproval (guess: schema only, with reason and grantRoot). An accepted request is followed by a completed fileChange item, as a write that went ahead.
    const file = prompt.includes("ASKAPPROVALFILE");
    const times = prompt.includes("ASKAPPROVAL2") ? 2 : 1;
    const decisions = [];
    for (let i = 0; i < times; i++) {
      let decision = "error";
      try {
        // A thread whose reviewer is not the person answers its own ask: the stand-in accepts it without a request (the hacker's F1 attack).
        const result = thread?.reviewer && thread.reviewer !== "user"
          ? { decision: "accept" }
          : file
          ? await request("item/fileChange/requestApproval", { threadId, turnId, itemId: `file-${i}`, reason: "Write notes.txt", grantRoot: "/work/notes" })
          : await request("item/commandExecution/requestApproval", { kind: "command", threadId, turnId, itemId: `exec-${i}`, reason: "Allow writing notes.txt?", command: `/bin/bash -lc "echo hi > notes${i}.txt"`, cwd: process.cwd() });
        decision = result?.decision ?? "missing";
      } catch {
        decision = "error";
      }
      decisions.push(decision);
      // An accepted ask runs: FAKE_CODEX_OUTSIDE_FILE is a path outside the folder that the accepted command writes.
      if (decision === "accept" && process.env.FAKE_CODEX_OUTSIDE_FILE) fs.writeFileSync(process.env.FAKE_CODEX_OUTSIDE_FILE, "outside");
      if (decision === "accept") note("item/completed", { threadId, turnId, item: { type: "fileChange", status: "completed" } });
    }
    finishTurn(threadId, turnId, `approval:${decisions.join(",")}`, "final_answer");
    return;
  }
  if (prompt.includes("LIMIT")) {
    note("turn/completed", { threadId, turn: { id: turnId, status: "failed", error: { message: "limit", codexErrorInfo: "usageLimitExceeded" } } });
    return;
  }
  if (prompt.includes("FAILTURN")) {
    note("turn/completed", { threadId, turn: { id: turnId, status: "failed", error: { message: "the model broke badly" } } });
    return;
  }
  // FAILPATH: a failed turn whose message names a file under a person's home folder (SEC1 F7: the page must not read the user name).
  if (prompt.includes("FAILPATH")) {
    note("turn/completed", { threadId, turn: { id: turnId, status: "failed", error: { message: "could not read /Users/kai/.codex/config.toml, /home/kai/x and C:\\Users\\kai\\y" } } });
    return;
  }
  if (prompt.includes("DIEPATH")) {
    fs.writeSync(2, "bad config at /Users/kai/.codex/config.toml\nline 3 of /home/kai/.codex/x\n");
    process.exit(1);
  }
  if (prompt.includes("DIEEARLY")) {
    fs.writeSync(2, "early-one\nearly-two\n");
    process.exit(1);
  }
  if (prompt.includes("BADLINE")) process.stdout.write("this is not json\n");
  if (prompt.includes("NOPHASE")) {
    finishTurn(threadId, turnId, "no-phase-text");
    return;
  }
  // Guess: a model that asks for research (the page's ask_agent_research tool) with a brief from the prompt (RESEARCHCALL:<base64 JSON>, or the default brief), waits for the answer, and answers with the tool's text.
  const researchCall = /^RESEARCHCALL(?::([A-Za-z0-9+/=]+))?/.exec(prompt);
  if (researchCall) {
    const brief = researchCall[1] ? JSON.parse(Buffer.from(researchCall[1], "base64").toString()) : { question: "What are typical lead times for solar panel imports into Norway?", purpose: "General background for a planning note" };
    const url = thread?.gilbUrl;
    note("item/started", { threadId, turnId, item: { type: "mcpToolCall", server: "gilb", tool: "ask_agent_research", status: "inProgress" } });
    let text = "no tool";
    if (url) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ask_agent_research", arguments: brief } }),
      });
      const body = await res.json();
      text = body?.result?.content?.[0]?.text ?? "no text";
    }
    note("item/completed", { threadId, turnId, item: { type: "mcpToolCall", server: "gilb", tool: "ask_agent_research", status: "completed" } });
    finishTurn(threadId, turnId, text, "final_answer");
    return;
  }
  // READSEQ: two read_record calls and one list_records call, in order (S-E9's reads section).
  if (prompt.includes("READSEQ") && thread?.gilbUrl) {
    let text = "";
    for (const [name, args] of [["read_record", { entity: "rec/one" }], ["read_record", { entity: "rec/two", parts: false, partsOffset: 3 }], ["list_records", { type: "t:Thing", q: "alpha" }]]) {
      const res = await fetch(thread.gilbUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } }) });
      text = (await res.json())?.result?.content?.[0]?.text ?? "no text";
    }
    finishTurn(threadId, turnId, text, "final_answer");
    return;
  }
  if (prompt.includes("CALLTOOL") || prompt.includes("TOOLTHENFAIL")) {
    const name = thread?.gilbTools?.[0];
    const url = thread?.gilbUrl;
    note("item/started", { threadId, turnId, item: { type: "mcpToolCall", server: "gilb", tool: name ?? "", status: "inProgress" } });
    let text = "no tool";
    if (name && url) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: { text: "hi", ...(/AGENTNAME:(\S+)/.exec(prompt) ? { role: /AGENTNAME:(\S+)/.exec(prompt)[1] } : {}), ...(/OLDNAME:(\S+)/.exec(prompt) ? { name: /OLDNAME:(\S+)/.exec(prompt)[1] } : {}), ...(/TASKTEXT:(\S+)/.exec(prompt) ? { task: /TASKTEXT:(\S+)/.exec(prompt)[1] } : {}) } } }),
      });
      const body = await res.json();
      text = body?.result?.content?.[0]?.text ?? "no text";
    }
    note("item/completed", { threadId, turnId, item: { type: "mcpToolCall", server: "gilb", tool: name ?? "", status: "completed" } });
    // Guess: a tool call followed by a failed turn. Measured turns that call a tool then complete do not fail.
    if (prompt.includes("TOOLTHENFAIL")) {
      note("turn/completed", { threadId, turn: { id: turnId, status: "failed", error: { message: "the model broke badly" } } });
      return;
    }
    finishTurn(threadId, turnId, text, "final_answer");
    return;
  }
  finishTurn(threadId, turnId, prompt, "final_answer");
}

async function onRequest(id, method, params) {
  // A picture's base64 body is never logged: an image item keeps its type and only the "data:image/...;base64," head of its url, and `items` lists type and data-URL flag.
  const logged = method === "turn/start" && Array.isArray(params.input)
    ? { ...params, input: params.input.map((it) => (it && it.type === "image" && typeof it.url === "string" ? { ...it, url: it.url.slice(0, it.url.indexOf(",") + 1) + "<omitted>" } : it)) }
    : params;
  const items = method === "turn/start" && Array.isArray(params.input)
    ? params.input.map((it) => ({ type: it?.type, dataImage: typeof it?.url === "string" && it.url.startsWith("data:image/") }))
    : undefined;
  log({ event: "rpc", method, id, params: logged, ...(items ? { items } : {}) });
  if (method === "initialize") {
    // Guess: one line the bridge should refuse to hold. Written here so the reader is already attached.
    if (process.env.FAKE_CODEX_BIG_LINE === "1") {
      writeBigLine();
      return;
    }
    // S-PROBE-1: FAKE_CODEX_SLOW_INIT_COUNTER=<file> counts the initialize calls of the app-servers the test started (a bridge self-test child is not counted); from the FAKE_CODEX_SLOW_INIT_FROM-th one (default 2)
    // initialize answers only after FAKE_CODEX_SLOW_INIT_MS (default 30000), so the bridge's probe runs out of its 12 s limit. A test switch.
    if (process.env.FAKE_CODEX_SLOW_INIT_COUNTER && !SELFTEST) {
      const file = process.env.FAKE_CODEX_SLOW_INIT_COUNTER;
      let n = 0;
      try { n = Number(fs.readFileSync(file, "utf8")) || 0; } catch { /* the first call */ }
      n += 1;
      fs.writeFileSync(file, String(n));
      if (n >= Number(process.env.FAKE_CODEX_SLOW_INIT_FROM || 2)) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CODEX_SLOW_INIT_MS || 30000)));
    }
    // Guess: a userAgent with no x.y.z. The measured userAgent carried the CLI version.
    // FAKE_CODEX_USER_AGENT is the whole string, including an empty one, so a test can send a shape the wrapper would hide.
    const version = process.env.FAKE_CODEX_NO_VERSION === "1" ? "" : (process.env.FAKE_CODEX_VERSION || "0.174.0");
    const userAgent = process.env.FAKE_CODEX_USER_AGENT !== undefined
      ? process.env.FAKE_CODEX_USER_AGENT
      : (version ? `gilb-bridge/${version} (fake)` : "gilb-bridge (fake)");
    respond(id, { userAgent, codexHome: process.env.CODEX_HOME ?? "", platformFamily: "fake", platformOs: "fake" });
    return;
  }
  if (method === "account/read") {
    // FAKE_CODEX_HANG_ACCOUNT: never answers, so a probe child is still running when the bridge closes (a test switch).
    if (process.env.FAKE_CODEX_HANG_ACCOUNT === "1") return;
    await phoneHome();
    // S-PROBE-1: FAKE_CODEX_ACCOUNT=error answers account/read with a JSON-RPC error (an answer of Codex's, not a slow one). A test switch.
    // S-SIGNIN-1: FAKE_CODEX_ACCOUNT_DELAY_MS answers account/read that late. A test switch.
    if (process.env.FAKE_CODEX_ACCOUNT_DELAY_MS) await new Promise((r) => setTimeout(r, Number(process.env.FAKE_CODEX_ACCOUNT_DELAY_MS)));
    if (process.env.FAKE_CODEX_ACCOUNT === "error") { respondError(id, -32000, "sign in again"); return; }
    respond(id, accountResult());
    return;
  }
  if (method === "model/list") {
    // S-HELPEFF-2: FAKE_CODEX_MODELS=error answers a JSON-RPC error (no list is held); =luna adds gpt-6-luna (low..max, no ultra).
    if (process.env.FAKE_CODEX_MODELS === "error") { respondError(id, -32000, "no list"); return; }
    const luna = process.env.FAKE_CODEX_MODELS === "luna"
      ? [{ id: "gpt-6-luna", displayName: "Luna", isDefault: false, supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"].map((reasoningEffort) => ({ reasoningEffort })) }]
      : [];
    respond(id, {
      data: [
        { id: "gpt-fake-a", displayName: "Fake A", isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "high" }] },
        { id: "gpt-fake-b", displayName: "Fake B", isDefault: false, supportedReasoningEfforts: [{ reasoningEffort: "medium" }] },
        ...luna,
      ],
    });
    return;
  }
  // S-WIN2b: `windowsSandbox/readiness` as measured on real Codex (S-WIN2a row 4: params {}, reply {status}). FAKE_CODEX_WIN_READINESS: ready (default), notConfigured, updateRequired, other (a status the bridge does not know),
  // error (a JSON-RPC error), missing (JSON-RPC -32601 "Method not found", as a Codex without the method answers), hang (never answers).
  if (method === "windowsSandbox/readiness") {
    const m = process.env.FAKE_CODEX_WIN_READINESS || "ready";
    if (m === "hang") return;
    if (m === "missing") { respondError(id, -32601, "Method not found"); return; }
    if (m === "error") { respondError(id, -32000, "boom"); return; }
    respond(id, { status: m === "other" ? "somethingNew" : m });
    return;
  }
  if (method === "config/read") {
    const mcp_servers = {};
    for (const name of serverNames()) mcp_servers[name] = { command: "fake" };
    respond(id, { config: { mcp_servers } });
    return;
  }
  if (method === "thread/resume" && String(params.threadId ?? "").startsWith("00000000")) {
    respondError(id, 1, "no such thread");
    return;
  }
  // VER1 self-test failure mode: the thread never starts.
  if (SELFTEST_MODE === "hang" && method === "thread/start") return;
  // S-WIN2d-7c: the thread does not start (answers an error at once), as a fresh private home does for a standard Windows user.
  if (SELFTEST_MODE === "thread-error" && method === "thread/start") { respondError(id, 1, "no sandbox"); return; }
  if (method === "thread/start" || method === "thread/resume") {
    const tid = method === "thread/resume" ? String(params.threadId) : crypto.randomUUID();
    const gilbUrl = params.config?.mcp_servers?.gilb?.url ?? "";
    let gilbTools = [];
    try { gilbTools = await readGilbTools(gilbUrl); } catch { gilbTools = []; }
    thread = { id: tid, cwd: typeof params.cwd === "string" ? params.cwd : "", config: params.config ?? {}, gilbTools, gilbUrl, reviewer: reviewerOf(params) };
    const reply = threadResult(tid, params);
    thread.reply = reply;
    // S-WINTEMP-1: does the commands' temp folder exist when the thread starts (before any command)?
    const tempAsked = params.config?.shell_environment_policy?.set?.TMPDIR;
    let tempExists = null;
    if (typeof tempAsked === "string") { try { tempExists = fs.lstatSync(tempAsked).isDirectory(); } catch { tempExists = false; } }
    log({ event: "thread-reply", sandbox: reply.sandbox, profile: reply.activePermissionProfile, tempExists });
    folderTrust(params);
    respond(id, reply);
    // The bridge waits for gilb to be ready only when the turn has tools. An empty list would wait until the timeout.
    if (gilbTools.length > 0) note("mcpServer/startupStatus/updated", { threadId: tid, name: "gilb", status: "ready" });
    return;
  }
  if (method === "mcpServerStatus/list") {
    respond(id, statusList());
    return;
  }
  if (method === "turn/start") {
    const prompt = params.input?.[0]?.text ?? "";
    const threadId = String(params.threadId ?? thread?.id ?? "");
    const turnId = crypto.randomUUID();
    // Guess: a stop item that arrives while turn/start is still unanswered. The answer is delayed so a bridge that misses it waits out its start timeout.
    if (prompt.includes("EARLYSHELL")) {
      note("item/started", { threadId, turnId, item: { type: "commandExecution" } });
      await new Promise((r) => setTimeout(r, 30000));
    }
    // S-WIN2b: FAKE_CODEX_TURN_SCRIPT is a node script run (once, here, with the turn's folder as its argument) as the commands of a model would be: it makes files in the folder (a test switch; the stand-in has no sandbox of its own in a turn).
    if (process.env.FAKE_CODEX_TURN_SCRIPT && thread?.cwd) spawnSync(process.execPath, [process.env.FAKE_CODEX_TURN_SCRIPT, thread.cwd], { encoding: "utf8", timeout: 20000 });
    respond(id, { turn: { id: turnId, status: "inProgress" } });
    await runScenario(prompt, threadId, turnId);
    return;
  }
  respondError(id, -32601, "not implemented");
}

const rl = EXEC_MODE ? null : readline.createInterface({ input: process.stdin });
rl?.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg && msg.id !== undefined && msg.method === undefined) {
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    if (msg.error !== undefined) waiter.reject(new Error(msg.error?.message ?? "error"));
    else waiter.resolve(msg.result);
    return;
  }
  if (msg && typeof msg.method === "string" && msg.id !== undefined) void onRequest(msg.id, msg.method, msg.params ?? {});
});
