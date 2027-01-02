/**
 * One Grok chat turn over `grok agent stdio` (ACP JSON-RPC), on the person's own Grok subscription.
 * The bridge calls these. Facts marked "measured" are from grok 1.0.77 on 2027-01-01
 * (probe runs b1 and b1b, and the four-turn, picture and probe-disk runs). Anything else is named as a guess.
 *
 * The page only ever sees the exported sentences, or "Grok: " plus a path-stripped error.
 * This file never reads auth.json, and a log line is kinds, ids, counts and times only.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const GROK_MIN_VERSION = "1.0.77";
/** Lowest model this chat runs: major 4, minor 7. A major with no minor counts as minor 0. */
export const GROK_MIN_MODEL: readonly [number, number] = [4, 7];
export const GROK_IDLE_MS = 35 * 60 * 1000;
export const GROK_TURN_MAX_MS = 24 * 60 * 60 * 1000;
export const GROK_KILL_GRACE_MS = 3000;
export const GROK_LINE_MAX = 16 * 1024 * 1024;
export const GROK_MCP_OUTPUT_MAX = 400_000;

export const GROK_NOT_INSTALLED = "Grok is not installed on this computer (the `grok` command was not found). Install it and sign in: the Connect window in the app shows the commands for your computer.";
export const GROK_TOO_OLD = "Grok 1.0.77 or newer is needed. Run `grok update`.";
export const GROK_APIKEY_MSG = "Grok is set to use an API key. This bridge runs Grok only on your own Grok subscription. Run `grok login` and sign in with your Grok account.";
export const GROK_NONE_MSG = "Grok is not signed in. Run `grok login` and sign in with your Grok account.";
export const GROK_UNREADABLE_MSG = "Grok did not confirm your subscription sign-in. Wait a minute, then try again. If this keeps happening, run `grok login`.";
export const GROK_NO_MODEL_MSG = "Your Grok account does not have Grok 4.7 or newer. This chat uses Grok from version 4.7.";
export const GROK_WINDOWS_MSG = "Grok is not available in this chat on Windows yet.";
export const GROK_LIMITS_MSG = "The bridge stopped this turn: Grok did not start with only this chat's tools.";
export const GROK_GUARD_MSG = "The bridge stopped this turn: Grok tried to use a tool this chat does not allow.";
export const GROK_IDLE_MSG = "Grok stopped answering, so the bridge stopped this turn.";
export const GROK_LINE_MSG = "The bridge stopped this turn: Grok sent more than it will read.";
export const GROK_RESUME_MSG = "The Grok session could not be resumed.";
export const GROK_REFUSED_MSG = "Grok refused this request (xAI's own filter). Word it differently, or use another AI.";
export const GROK_PLAN_LIMIT_MSG = "Your Grok plan has reached its limit. Try again later.";
export const GROK_NO_ANSWER_MSG = "Grok gave no answer.";
export const GROK_MODEL_MSG = "Grok did not accept that model or effort.";

/** A `grok models` sentence this bridge has not measured. The version is the one `grok --version` already parsed. */
export function grokUnknownCliMsg(version: string): string {
  return `This bridge does not know Grok ${version} yet. Update the bridge.`;
}

/** A stopReason that is not one of the five this bridge handles. A token that is not a short name is not repeated. */
export function grokUnknownStopMsg(stop: string): string {
  return /^[a-z0-9_]{1,40}$/.test(stop)
    ? `This bridge does not know the Grok stop ${stop} yet. Update the bridge.`
    : "This bridge does not know this Grok stop yet. Update the bridge.";
}

/** The account no longer has this model. The id is one this bridge already accepted as a model id. */
export function grokMissingModelMsg(model: string): string {
  return `Grok does not have the model ${model}.`;
}

/** `grok models` gets a private `--leader-socket`. The batch 1 probe used that flag and still read the sign-in sentence. */
const VERSION_MS = 10_000;
const STEP_MS = 20_000;
const CANCEL_WAIT_MS = 1000;
/** A hand-off may run half an hour, so an open tool call waits four times the usual silence. */
const TOOL_IDLE_FACTOR = 4;
const MODEL_ID_RE = /^[a-z0-9][a-z0-9.-]{0,62}$/;
const LABEL_MAX = 60;
const NAME_MAX = 40;
const ERROR_MAX = 500;
const PAIR = ["search_tool", "use_tool"];

/**
 * Names copied from the parent. A keep list: a drop list cannot know every secret name.
 * The eight proxy names are both cases, because tools read either.
 */
export const GROK_ENV_KEEP: readonly string[] = [
  "PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "USER", "LOGNAME", "SHELL", "TERM",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE",
];

/**
 * Names this module sets itself, after the keep. Every one of them is named in ~/.grok/docs/user-guide
 * (05-configuration.md, 14-headless-mode.md, 26-config-reference.md, or 07-mcp-servers.md).
 * Claude and Cursor source switches are compat.claude.* and compat.cursor.* (MCPS, SKILLS, HOOKS, RULES, AGENTS).
 */
const GROK_ENV_SET_FALSE = [
  "GROK_MANAGED_MCPS_ENABLED",
  "GROK_MANAGED_MCP_GATEWAY_TOOLS_ENABLED",
  "GROK_CLAUDE_MCPS_ENABLED",
  "GROK_CLAUDE_SKILLS_ENABLED",
  "GROK_CLAUDE_HOOKS_ENABLED",
  "GROK_CLAUDE_RULES_ENABLED",
  "GROK_CLAUDE_AGENTS_ENABLED",
  "GROK_CURSOR_MCPS_ENABLED",
  "GROK_CURSOR_SKILLS_ENABLED",
  "GROK_CURSOR_HOOKS_ENABLED",
  "GROK_CURSOR_RULES_ENABLED",
  "GROK_CURSOR_AGENTS_ENABLED",
] as const;

/** The two-tool profile of batch 1b. An empty body: the system text goes in session/new `_meta.systemPromptOverride` (way b). */
export const GROK_PROFILE = "---\nname: gilb\ndescription: Isolated gilb agent\ntools: search_tool, use_tool\n---\n\n";

/**
 * Two layers. `[permission] deny` stopped Bash, Edit, Write, Grep, WebFetch and WebSearch even when those tools were offered
 * (measured, G4 way iv). A bare "Read" also denies search_tool (measured, grok 1.0.77: "deny rule on read"), so Read is two
 * path rules. "Read(/**)" refuses a file read, including use_tool's tool_input_file and file. "Read(~/**)" covers a path
 * written with a leading ~/. , which grok matches as that spelling and not as the home folder. "Read(**)" would blank a
 * pathless search, so it is not used. The other six names do not stop search_tool or a gilb tool (measured, one turn with
 * all six and no Read rule: search_tool answered and a gilb tool ran).
 * Memory off is the second layer (measured, H2: either flag, or both, left no memory-v2 directory).
 * Telemetry, trace upload and auto-update are off so a private home does not phone home or rewrite itself.
 *
 * A tool call waits on Grok's own `tool_timeout_sec`. The grok binary's MCP config comment documents it as
 * "tool call timeout in seconds (default: 6000)". 6000 seconds is longer than a code_run of 1800 seconds and longer
 * than an approval wait plus that cap, so this file does not set the key. `MCP_TIMEOUT` (milliseconds) and
 * `GROK_MCP_STARTUP_TIMEOUT_SECS` cover the client and startup only, not this wait.
 */
export const GROK_CONFIG = `[permission]
deny = [
  "Bash",
  "Read(/**)",
  "Read(~/**)",
  "Edit",
  "Write",
  "Grep",
  "WebFetch",
  "WebSearch",
]

[memory]
enabled = false

[memory_v2]
enabled = false

[features]
telemetry = false

[telemetry]
trace_upload = false

[cli]
auto_update = false
`;

const SIGN_SUB = "You are logged in with grok.com.";
const SIGN_KEY = "You are using XAI_API_KEY.";
const SIGN_NONE = "You are not authenticated.";

export type GrokSignIn = "subscription" | "apiKey" | "none" | "unknown";

export interface GrokModel {
  id: string;
  label: string;
  default: boolean;
  efforts: string[];
  /** `models.availableModels[]._meta.totalContextTokens`. Absent when that reply has none. */
  contextTokens?: number;
}

export interface GrokUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedReadTokens?: number;
  reasoningTokens?: number;
  modelCalls?: number;
  /** `_meta.totalTokens`, the context size. Measured on the prompt result. */
  totalTokens?: number;
}

export interface GrokTurnResult {
  answer?: string;
  error?: string;
  sessionId: string;
  model: string;
  usage?: GrokUsage;
  /** The chosen model's `_meta.totalContextTokens`. Absent when that reply has none. */
  contextTokens?: number;
  resumeFailed?: true;
  bridgeRefused?: true;
  signInRefused?: true;
}

export interface GrokProbeResult {
  installed: boolean;
  version: string | null;
  supported: boolean;
  signIn: GrokSignIn;
  models: GrokModel[] | null;
  reason?: string;
  failed?: true;
}

export interface GrokLaunch {
  command: string;
  prefix?: readonly string[];
}

export interface GrokImage {
  mediaType: string;
  data: string;
}

export interface GrokGilb {
  url: string;
  headers?: Record<string, string> | readonly { name: string; value: string }[];
}

/** The bridge keeps this and calls {@link cancelGrokTurn}. `cancel` is filled in as soon as the child exists. */
export interface GrokCancelHandle {
  sessionId: string | null;
  pid: number | null;
  cancel: () => void;
  /** Moves the silence clock. The bridge calls it while a code tool, or the card before it, is still waiting. */
  touch?: () => void;
}

export interface GrokTurnInput {
  launch: GrokLaunch;
  cwd: string;
  env: NodeJS.ProcessEnv;
  grokHome: string;
  profilePath: string;
  system: string;
  prompt: string;
  images: readonly GrokImage[];
  model?: string;
  effort?: string;
  resumeSessionId?: string;
  gilb: GrokGilb;
  anyModel: boolean;
  /**
   * Maps an asked effort onto one this model lists. The bridge passes its own `clampEffort`.
   * Absent: an effort the model lists is sent, and any other effort is left unset. The turn is not failed for it.
   */
  clampEffort?: (asked: string | undefined, supported: readonly string[] | undefined) => string | undefined;
  limits: { idleMs: number; turnMaxMs: number };
  log: (line: string) => void;
  onChild: (child: ChildProcess) => void;
  onStatus: (status: { tools: string[] | null; model: string }) => void;
  isCancelled: () => boolean;
  /** Strips the person's folders from a sentence the page will show. The bridge passes its own. */
  noPaths: (text: string) => string;
  platform?: string;
  extraKeep?: readonly string[];
  /** Filled with the live handle before the first request, when the caller wants {@link cancelGrokTurn}. */
  hold?: { current: GrokCancelHandle | null };
  /**
   * `--diag` only. One short line: times and a tool name, never the person's text, name or path.
   * Absent: nothing is written. The bridge passes it only when `--diag` is on.
   */
  diag?: (line: string) => void;
}

export interface GrokProbeInput {
  launch: GrokLaunch;
  cwd: string;
  env: NodeJS.ProcessEnv;
  grokHome: string;
  anyModel?: boolean;
  platform?: string;
  extraKeep?: readonly string[];
  log?: (line: string) => void;
  /** Each child, including the short version and models runs, before this function waits on it. */
  onChild?: (child: ChildProcess) => void;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errno(e: unknown): string {
  return isRecord(e) && typeof e.code === "string" ? e.code : "";
}

/** An extra keep name that could carry a key is refused, so a caller cannot put an API key back. */
function extraNameOk(name: string): boolean {
  const u = name.toUpperCase();
  if (u.startsWith("XAI_") || u.startsWith("GROK_")) return false;
  if (u.includes("KEY") || u.includes("TOKEN") || u.includes("SECRET") || u.includes("AUTH")) return false;
  return name.length > 0;
}

/**
 * The environment a Grok child gets. Only {@link GROK_ENV_KEEP} is copied, then the Grok switches are set.
 * `extraKeep` is for a test stand-in's own control names. It cannot add an XAI_ or GROK_ name, or any name that holds KEY, TOKEN, SECRET or AUTH.
 */
export function grokChildEnv(
  env: NodeJS.ProcessEnv,
  opts: { grokHome: string; authPath: string; platform?: string; extraKeep?: readonly string[] },
): NodeJS.ProcessEnv {
  const win = (opts.platform ?? process.platform) === "win32";
  const fold = (n: string) => (win ? n.toUpperCase() : n);
  const extra = (opts.extraKeep ?? []).filter(extraNameOk);
  const keep = new Set([...GROK_ENV_KEEP, ...extra].map(fold));
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (keep.has(fold(k)) && typeof v === "string") out[k] = v;
  }
  out.GROK_HOME = opts.grokHome;
  out.GROK_AUTH_PATH = opts.authPath;
  out.GROK_DISABLE_EXPERIMENTS = "1";
  out.GROK_DISABLE_API_KEY_AUTH = "1";
  out.GROK_DISABLE_AUTOUPDATER = "1";
  out.GROK_MEMORY = "0";
  out.GROK_MAX_MCP_OUTPUT_BYTES = String(GROK_MCP_OUTPUT_MAX);
  for (const name of GROK_ENV_SET_FALSE) out[name] = "false";
  return out;
}

/**
 * Where the subscription file lives. The person's GROK_AUTH_PATH, else `<their GROK_HOME>/auth.json`, else `<home>/.grok/auth.json`.
 * Builds the path only. Never opens the file.
 */
export function grokAuthPath(env: NodeJS.ProcessEnv, home: string): string {
  const own = env.GROK_AUTH_PATH;
  if (typeof own === "string" && own.trim() !== "") return own;
  const grokHome = env.GROK_HOME;
  if (typeof grokHome === "string" && grokHome.trim() !== "") return path.join(grokHome, "auth.json");
  return path.join(home, ".grok", "auth.json");
}

function writeIfChanged(file: string, body: string): void {
  let current = "";
  try {
    current = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (errno(e) !== "ENOENT") throw e;
  }
  if (current === body) return;
  const tmp = `${file}.tmp-${crypto.randomBytes(4).toString("hex")}`;
  fs.writeFileSync(tmp, body, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/**
 * Makes the private Grok home (mode 0700). A link is refused, and so is a folder owned by someone else.
 * Writes `gilb.md` and `config.toml` through a temp file, and only when the bytes differ.
 */
export function prepareGrokHome(dir: string): { ok: true; profilePath: string } | { ok: false; reason: "link" | "owner" | "not-folder" | "failed" } {
  try {
    if (fs.existsSync(dir) || fs.lstatSync(dir, { throwIfNoEntry: false })) {
      const st = fs.lstatSync(dir);
      if (st.isSymbolicLink()) return { ok: false, reason: "link" };
      if (!st.isDirectory()) return { ok: false, reason: "not-folder" };
      const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
      if (uid !== undefined && st.uid !== uid) return { ok: false, reason: "owner" };
    }
  } catch (e) {
    if (errno(e) !== "ENOENT") return { ok: false, reason: "failed" };
  }
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink()) return { ok: false, reason: "link" };
    if (!st.isDirectory()) return { ok: false, reason: "not-folder" };
    const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
    if (uid !== undefined && st.uid !== uid) return { ok: false, reason: "owner" };
    fs.chmodSync(dir, 0o700);
    writeIfChanged(path.join(dir, "gilb.md"), GROK_PROFILE);
    writeIfChanged(path.join(dir, "config.toml"), GROK_CONFIG);
    return { ok: true, profilePath: path.join(dir, "gilb.md") };
  } catch {
    // mkdir, chmod or rename failed. The reason is a code, not a page sentence; the bridge maps it later.
    return { ok: false, reason: "failed" };
  }
}

export class GrokCallError extends Error {
  readonly kind: "timeout" | "exit" | "rpc" | "line";
  readonly code?: number;
  readonly data?: unknown;
  constructor(
    message: string,
    kind: "timeout" | "exit" | "rpc" | "line",
    code?: number,
    data?: unknown,
  ) {
    super(message);
    this.name = "GrokCallError";
    this.kind = kind;
    if (code !== undefined) this.code = code;
    if (data !== undefined) this.data = data;
  }
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: GrokCallError) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * JSON-RPC 2.0 over stdio, one JSON object per line. Every line this side writes carries `"jsonrpc":"2.0"` (measured: Grok sends it too).
 * One StringDecoder per stream, so a character cut by a chunk boundary stays one character.
 */
export class GrokRpc {
  readonly child: ChildProcess;
  private buf = "";
  private errBuf = "";
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private note: (method: string, params: Record<string, unknown>) => void = () => {};
  private asked: (method: string, id: unknown, params: Record<string, unknown>) => void = () => {};
  private onActivity: () => void = () => {};
  private onLineTooLong: () => void = () => {};
  private outDec = new StringDecoder("utf8");
  private errDec = new StringDecoder("utf8");
  private tooLong = false;
  private exited = false;
  private spawnCode = "";
  /** The first stderr line, or the spawn error text. Callers strip paths before anyone sees it. */
  private exitWhy = "";

  constructor(child: ChildProcess) {
    this.child = child;
    child.on("close", () => {
      this.exited = true;
      const rest = this.outDec.end();
      if (rest) this.pushOut(rest);
      const errRest = this.errDec.end();
      if (errRest) this.pushErr(errRest);
      if (this.errBuf.trim()) this.rememberWhy(this.errBuf);
      this.failAll(new GrokCallError("exited", "exit"));
    });
    child.stderr?.on("data", (d: Buffer | string) => {
      this.pushErr(typeof d === "string" ? d : this.errDec.write(d));
    });
    child.stdout?.on("data", (d: Buffer | string) => {
      this.pushOut(typeof d === "string" ? d : this.outDec.write(d));
    });
    child.stdin?.on("error", () => {
      // The child has already closed the pipe. Writing would throw; there is nothing to recover.
    });
    child.on("error", (e) => {
      this.spawnCode = errno(e);
      this.exited = true;
      if (!this.exitWhy && e instanceof Error && e.message) this.exitWhy = e.message.slice(0, 300);
      // The Node message names the command path. Callers map ENOENT to the installed sentence.
      this.failAll(new GrokCallError(this.spawnCode === "ENOENT" ? "ENOENT" : "exited", "exit"));
    });
  }

  onNotification(fn: (method: string, params: Record<string, unknown>) => void): void { this.note = fn; }
  onServerRequest(fn: (method: string, id: unknown, params: Record<string, unknown>) => void): void { this.asked = fn; }
  /** A complete line arrived. The idle clock uses this. */
  setActivity(fn: () => void): void { this.onActivity = fn; }
  setLineTooLong(fn: () => void): void { this.onLineTooLong = fn; }
  lineTooLong(): boolean { return this.tooLong; }
  hasExited(): boolean { return this.exited; }
  /** `ENOENT` when the command was not found. Empty otherwise. */
  spawnError(): string { return this.spawnCode; }
  /** The first line from the child before it died. May contain a path. Empty when it said nothing. */
  exitLine(): string { return this.exitWhy; }

  private failAll(err: GrokCallError): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private pushOut(text: string): void {
    if (this.tooLong) return;
    this.buf += text;
    this.drain();
  }

  private pushErr(text: string): void {
    if (this.tooLong) return;
    this.errBuf += text;
    let i = this.errBuf.indexOf("\n");
    while (i >= 0) {
      if (i > GROK_LINE_MAX) { this.noteTooLong(); return; }
      this.rememberWhy(this.errBuf.slice(0, i));
      this.errBuf = this.errBuf.slice(i + 1);
      this.onActivity();
      i = this.errBuf.indexOf("\n");
    }
    if (this.errBuf.length > GROK_LINE_MAX) this.noteTooLong();
  }

  private rememberWhy(line: string): void {
    if (this.exitWhy) return;
    const trimmed = line.trim();
    if (trimmed) this.exitWhy = trimmed.slice(0, 300);
  }

  private noteTooLong(): void {
    if (this.tooLong) return;
    this.tooLong = true;
    this.buf = "";
    this.errBuf = "";
    this.failAll(new GrokCallError("line too long", "line"));
    this.onLineTooLong();
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    if (this.exited) {
      return Promise.reject(new GrokCallError(this.spawnCode === "ENOENT" ? "ENOENT" : "exited", "exit"));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new GrokCallError("timed out", "timeout"));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  respond(id: unknown, result: unknown): void {
    this.write({ jsonrpc: "2.0", id, result });
  }

  respondError(id: unknown, code: number, message: string): void {
    this.write({ jsonrpc: "2.0", id, error: { code, message } });
  }

  private write(obj: unknown): void {
    try {
      this.child.stdin?.write(`${JSON.stringify(obj)}\n`);
    } catch {
      // The pipe is already closed. The pending request fails when the child closes.
    }
  }

  private drain(): void {
    if (this.tooLong) return;
    let i = this.buf.indexOf("\n");
    while (i >= 0) {
      if (i > GROK_LINE_MAX) { this.noteTooLong(); return; }
      const raw = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      this.onActivity();
      i = this.buf.indexOf("\n");
      const line = raw.trim();
      if (!line) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        // Not a JSON message. The idle clock already moved for this line.
        continue;
      }
      const msg = isRecord(parsed) ? parsed : null;
      if (!msg) continue;
      const method = typeof msg.method === "string" ? msg.method : "";
      if (method && msg.id !== undefined) {
        this.asked(method, msg.id, isRecord(msg.params) ? msg.params : {});
        continue;
      }
      if (msg.id !== undefined && !method) {
        const id = typeof msg.id === "number" ? msg.id : Number(msg.id);
        const p = Number.isInteger(id) ? this.pending.get(id) : undefined;
        if (!p) continue;
        clearTimeout(p.timer);
        this.pending.delete(id);
        if (msg.error !== undefined) {
          const err = isRecord(msg.error) ? msg.error : {};
          const message = typeof err.message === "string" && err.message.trim() ? err.message : "the request failed";
          const code = typeof err.code === "number" ? err.code : undefined;
          if (code === undefined) p.reject(new GrokCallError(message, "rpc"));
          else if (err.data === undefined) p.reject(new GrokCallError(message, "rpc", code));
          else p.reject(new GrokCallError(message, "rpc", code, err.data));
        } else {
          p.resolve(msg.result);
        }
      } else if (method) {
        this.note(method, isRecord(msg.params) ? msg.params : {});
      }
    }
    if (this.buf.length > GROK_LINE_MAX) this.noteTooLong();
  }
}

/** The first line of `grok models`. Only the three measured sentences count; anything else is unknown. */
export function grokSignIn(text: string): GrokSignIn {
  const line = text.split(/\r?\n/).map((s) => s.trim()).find((s) => s !== "") ?? "";
  if (line === SIGN_SUB) return "subscription";
  if (line === SIGN_KEY) return "apiKey";
  if (line === SIGN_NONE) return "none";
  return "unknown";
}

function optionId(v: unknown): string {
  if (!isRecord(v)) return "";
  const id = v.value ?? v.id;
  return typeof id === "string" ? id : "";
}

function optionLabel(v: unknown): string {
  if (!isRecord(v)) return "";
  const label = v.name ?? v.label;
  return typeof label === "string" ? label : "";
}

function configEfforts(options: unknown[]): string[] {
  const effortOpt = options.find((o) => isRecord(o) && o.id === "reasoning_effort");
  const efforts: string[] = [];
  if (isRecord(effortOpt) && Array.isArray(effortOpt.options)) {
    for (const item of effortOpt.options) {
      const id = optionId(item);
      if (MODEL_ID_RE.test(id) && !efforts.includes(id)) efforts.push(id);
    }
  }
  return efforts;
}

function modelMeta(root: Record<string, unknown>, id: string): Record<string, unknown> | null {
  const models = isRecord(root.models) && Array.isArray(root.models.availableModels) ? root.models.availableModels : [];
  for (const item of models) {
    if (isRecord(item) && item.modelId === id && isRecord(item._meta)) return item._meta;
  }
  return null;
}

/**
 * Efforts for one model. `models.availableModels[]._meta.reasoningEfforts[].id` is per model
 * (measured on grok 1.0.77, 2027-01-01, b1/out/G3.jsonl: grok-4.5 has high, medium, low; the others there also have xhigh).
 * `supportsReasoningEffort: false` means this model has no effort, so the shared list is not used.
 * A model with no list of its own, that does not say that, gets the `configOptions` list.
 */
function effortsFor(meta: Record<string, unknown> | null, fallback: readonly string[]): string[] {
  if (!meta) return [...fallback];
  if (meta.supportsReasoningEffort === false) return [];
  if (!Array.isArray(meta.reasoningEfforts)) return [...fallback];
  const efforts: string[] = [];
  for (const item of meta.reasoningEfforts) {
    const id = isRecord(item) && typeof item.id === "string" ? item.id : "";
    if (MODEL_ID_RE.test(id) && !efforts.includes(id)) efforts.push(id);
  }
  return efforts.length > 0 ? efforts : [...fallback];
}

function contextTokensOf(meta: Record<string, unknown> | null): number | undefined {
  const n = meta?.totalContextTokens;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > Number.MAX_SAFE_INTEGER) return undefined;
  return n;
}

/**
 * Models from `session/new` `configOptions` (id "model"), with each model's own efforts and context from `models.availableModels`.
 * A model id that is not a short token, or a label longer than 60 characters, is left out. null when the model select is missing.
 */
export function parseGrokModels(result: unknown): GrokModel[] | null {
  const root = isRecord(result) ? result : null;
  const options = root && Array.isArray(root.configOptions) ? root.configOptions : null;
  if (!options || !root) return null;
  const modelOpt = options.find((o) => isRecord(o) && o.id === "model");
  if (!isRecord(modelOpt) || !Array.isArray(modelOpt.options)) return null;
  const fallback = configEfforts(options);
  const current = typeof modelOpt.currentValue === "string" ? modelOpt.currentValue : "";
  const models: GrokModel[] = [];
  for (const item of modelOpt.options) {
    const id = optionId(item);
    if (!MODEL_ID_RE.test(id)) continue;
    const label = optionLabel(item);
    if (label.length > LABEL_MAX) continue;
    const meta = modelMeta(root, id);
    const row: GrokModel = { id, label: label || id, default: id === current, efforts: effortsFor(meta, fallback) };
    const context = contextTokensOf(meta);
    if (context !== undefined) row.contextTokens = context;
    models.push(row);
  }
  return models;
}

/** Major, then minor. A major with no minor is minor 0. A suffix such as `-beta` or `-build-fast` is not part of the number. null when the id is not `grok-` and digits. */
export function grokModelVersion(id: string): [number, number] | null {
  const match = /^grok-(\d+)(?:\.(\d+))?/.exec(id);
  if (!match) return null;
  return [Number(match[1]), match[2] === undefined ? 0 : Number(match[2])];
}

function versionCompare(a: readonly [number, number], b: readonly [number, number]): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  return a[1] - b[1];
}

/**
 * The highest allowed version. Among ids with that same major and minor, the one Grok marks default, else the first listed.
 * null when none of them is allowed. A person who has Grok 5 gets it even when Grok's own default is still 4.7.
 */
export function chooseGrokModel(models: readonly GrokModel[] | null, opts: { anyModel: boolean }): string | null {
  if (!models) return null;
  const allowed = models.filter((m) => grokModelAllowed(m.id, opts));
  let best: [number, number] | null = null;
  for (const model of allowed) {
    const version = grokModelVersion(model.id);
    if (!version) continue;
    if (!best || versionCompare(version, best) > 0) best = version;
  }
  if (!best) return allowed.find((m) => m.default)?.id ?? allowed[0]?.id ?? null;
  const same = allowed.filter((model) => {
    const version = grokModelVersion(model.id);
    return version !== null && version[0] === best[0] && version[1] === best[1];
  });
  return same.find((m) => m.default)?.id ?? same[0]?.id ?? null;
}

/** True from Grok 4.7 up: major, then minor, as numbers. `anyModel` (tests) allows any grok id that matches the token rule. */
export function grokModelAllowed(id: string, opts: { anyModel: boolean }): boolean {
  if (!MODEL_ID_RE.test(id) || !id.startsWith("grok-")) return false;
  if (opts.anyModel) return true;
  const version = grokModelVersion(id);
  if (!version) return false;
  return versionCompare(version, GROK_MIN_MODEL) >= 0;
}

function metaToolName(update: Record<string, unknown>): string {
  const meta = isRecord(update._meta) ? update._meta : null;
  const tool = meta && isRecord(meta["x.ai/tool"]) ? meta["x.ai/tool"] : null;
  return tool && typeof tool.name === "string" ? tool.name : "";
}

function calledName(update: Record<string, unknown>): string {
  const raw = isRecord(update.rawInput) ? update.rawInput : null;
  if (raw && typeof raw.tool_name === "string" && raw.tool_name) return raw.tool_name;
  const title = typeof update.title === "string" ? update.title : "";
  if (title && title !== "use_tool" && title !== "search_tool") return title;
  return "";
}

/** use_tool is the meta name, the title, or a rawInput.tool_name. A built-in title alone is not one. */
function isUseTool(update: Record<string, unknown>): boolean {
  const meta = metaToolName(update);
  const title = typeof update.title === "string" ? update.title : "";
  const raw = isRecord(update.rawInput) ? update.rawInput : null;
  if (meta === "use_tool" || title === "use_tool") return true;
  return Boolean(raw && typeof raw.tool_name === "string" && raw.tool_name);
}

function statusIs(update: Record<string, unknown>, name: string): boolean {
  return typeof update.status === "string" && update.status.toLowerCase() === name;
}

/** A foreign use_tool is still allowed until Grok reports it completed. `failed` is Grok's own refusal, not a completed call. */
function completed(update: Record<string, unknown>): boolean {
  return statusIs(update, "completed");
}

/** A call that completed or failed is finished, so it no longer holds the silence limit open. */
function toolOver(update: Record<string, unknown>): boolean {
  return statusIs(update, "completed") || statusIs(update, "failed");
}

export interface GrokToolDecision {
  ok: boolean;
  /** Set when this id may be named again by an update that carries no name. */
  id: string | null;
  /** The refused tool's name, cut to 40 characters. Absent when ok. */
  name?: string;
}

function hasOwn(row: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(row, key);
}

/**
 * A `tool_call` or `tool_call_update`. Allowed: search_tool; use_tool of a `gilb__` tool; use_tool of any other name
 * only while it has not completed (measured: Grok itself then fails it with "is not a valid MCP tool name"); an update
 * with no name whose toolCallId was already allowed. `allowedIds` is that set for this turn. One update does not carry the history.
 * A use_tool whose rawInput itself has `tool_input_file` or `file` is refused at once, completed or not, and whatever name it carries.
 */
export function grokToolAllowed(update: unknown, allowedIds?: ReadonlySet<string>): GrokToolDecision {
  const row = isRecord(update) ? update : null;
  if (!row) return { ok: false, id: null, name: "tool" };
  const id = typeof row.toolCallId === "string" && row.toolCallId ? row.toolCallId : null;
  const meta = metaToolName(row);
  const title = typeof row.title === "string" ? row.title : "";
  const called = calledName(row);
  const use = isUseTool(row);
  const raw = isRecord(row.rawInput) ? row.rawInput : null;
  if (use && raw && (hasOwn(raw, "tool_input_file") || hasOwn(raw, "file"))) {
    return { ok: false, id, name: (called || "use_tool").slice(0, NAME_MAX) };
  }
  const search = meta === "search_tool" || title === "search_tool" || called === "search_tool";
  if (search) return { ok: true, id };
  if (use && called.startsWith("gilb__")) return { ok: true, id };
  if (use && called && !called.startsWith("gilb__")) {
    if (!completed(row)) return { ok: true, id };
    return { ok: false, id, name: called.slice(0, NAME_MAX) };
  }
  if (!meta && !title && !called && id && allowedIds?.has(id)) return { ok: true, id };
  const shown = (called || title || meta || "tool").slice(0, NAME_MAX);
  return { ok: false, id, name: shown };
}

/**
 * Tool names in this session's `tool_definitions.json`, or null when that file is not under `<grokHome>/sessions`.
 * Measured on grok 1.0.77, 2027-01-01 (b2/when.json): absent after `session/new` and before any prompt, at once and
 * one second later. `session/resume` of that same never-prompted session is also absent. A finished turn leaves
 * the file (batch 1b homes, and the b2 real run: search_tool and use_tool). Resume of that prompted session found
 * exactly those two names before the next prompt. A version that never writes the file is handled by the caller.
 * The walk does not follow a link.
 */
export function grokToolsOfSession(grokHome: string, sessionId: string): string[] | null {
  if (!sessionId || sessionId.includes("/") || sessionId.includes("\\") || sessionId === "." || sessionId === "..") return null;
  const root = path.join(grokHome, "sessions");
  let rootStat: fs.Stats;
  try {
    rootStat = fs.lstatSync(root);
  } catch (e) {
    if (errno(e) === "ENOENT") return null;
    return null;
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return null;
  const stack = [root];
  let seen = 0;
  while (stack.length) {
    const dir = stack.pop();
    if (!dir) break;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (++seen > 4000) return null;
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === sessionId) {
          const file = path.join(full, "tool_definitions.json");
          try {
            if (fs.lstatSync(file).isSymbolicLink()) return null;
            const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
            if (!Array.isArray(parsed)) return [];
            const names: string[] = [];
            for (const item of parsed) {
              const fn = isRecord(item) && isRecord(item.function) ? item.function : null;
              const name = fn && typeof fn.name === "string" ? fn.name : "";
              if (name) names.push(name);
            }
            return names;
          } catch (e) {
            if (errno(e) === "ENOENT") return null;
            return [];
          }
        }
        stack.push(full);
      }
    }
  }
  return null;
}

/**
 * Removes the folder this session left under `<grokHome>/sessions`. A link is left where it is, and the walk does not follow one.
 * Used after a probe, which makes a session and then has no further use for it.
 */
function removeGrokSession(grokHome: string, sessionId: string): void {
  if (!sessionId || sessionId.includes("/") || sessionId.includes("\\") || sessionId === "." || sessionId === "..") return;
  const root = path.join(grokHome, "sessions");
  let rootStat: fs.Stats;
  try {
    rootStat = fs.lstatSync(root);
  } catch {
    return;
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return;
  const stack = [root];
  let seen = 0;
  while (stack.length) {
    const dir = stack.pop();
    if (!dir) break;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (++seen > 4000) return;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (!ent.isDirectory()) continue;
      if (ent.name === sessionId) {
        try {
          if (!fs.lstatSync(full).isSymbolicLink()) fs.rmSync(full, { recursive: true, force: true });
        } catch {
          // The probe still answers. A folder left behind is not a failed hello.
        }
        return;
      }
      stack.push(full);
    }
  }
}

function samePair(names: readonly string[]): boolean {
  if (names.length !== PAIR.length) return false;
  const set = new Set(names);
  return PAIR.every((n) => set.has(n));
}

/** `grok 1.0.77 (hash) [stable]` → `1.0.77`. null when no x.y.z is there. */
export function grokVersionOf(text: string): string | null {
  const m = /(\d+\.\d+\.\d+)/.exec(text);
  return m ? m[1] ?? null : null;
}

export function grokVersionAtLeast(version: string, min = GROK_MIN_VERSION): boolean {
  const parse = (s: string) => s.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  const a = parse(version);
  const b = parse(min);
  if (a.length < 3 || b.length < 3 || a.some((n) => !Number.isInteger(n)) || b.some((n) => !Number.isInteger(n))) return false;
  for (let i = 0; i < 3; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return true;
}

function countOf(v: unknown): number | undefined {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > Number.MAX_SAFE_INTEGER) return undefined;
  return v;
}

function usageOf(result: unknown): GrokUsage | undefined {
  const meta = isRecord(result) && isRecord(result._meta) ? result._meta : null;
  if (!meta) return undefined;
  const raw = isRecord(meta.usage) ? meta.usage : null;
  const usage: GrokUsage = {};
  let any = false;
  if (raw) {
    const inputTokens = countOf(raw.inputTokens);
    const outputTokens = countOf(raw.outputTokens);
    const cachedReadTokens = countOf(raw.cachedReadTokens);
    const reasoningTokens = countOf(raw.reasoningTokens);
    const modelCalls = countOf(raw.modelCalls);
    if (inputTokens !== undefined) { usage.inputTokens = inputTokens; any = true; }
    if (outputTokens !== undefined) { usage.outputTokens = outputTokens; any = true; }
    if (cachedReadTokens !== undefined) { usage.cachedReadTokens = cachedReadTokens; any = true; }
    if (reasoningTokens !== undefined) { usage.reasoningTokens = reasoningTokens; any = true; }
    if (modelCalls !== undefined) { usage.modelCalls = modelCalls; any = true; }
  }
  const totalTokens = countOf(meta.totalTokens);
  if (totalTokens !== undefined) { usage.totalTokens = totalTokens; any = true; }
  return any ? usage : undefined;
}

function chunkText(update: Record<string, unknown>): string {
  const content = update.content;
  if (typeof content === "string") return content;
  if (isRecord(content) && typeof content.text === "string") return content.text;
  if (Array.isArray(content)) {
    let out = "";
    for (const part of content) {
      if (isRecord(part) && typeof part.text === "string") out += part.text;
    }
    return out;
  }
  return "";
}

function currentOf(result: unknown, id: string): string {
  const options = isRecord(result) && Array.isArray(result.configOptions) ? result.configOptions : [];
  const opt = options.find((o) => isRecord(o) && o.id === id);
  return isRecord(opt) && typeof opt.currentValue === "string" ? opt.currentValue : "";
}

function headerList(headers: GrokGilb["headers"]): { name: string; value: string }[] {
  if (!headers) return [];
  if (Array.isArray(headers)) {
    const out: { name: string; value: string }[] = [];
    for (const item of headers) {
      if (item && typeof item.name === "string" && typeof item.value === "string") out.push({ name: item.name, value: item.value });
    }
    return out;
  }
  const out: { name: string; value: string }[] = [];
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === "string") out.push({ name, value });
  }
  return out;
}

function gilbServer(gilb: GrokGilb): Record<string, unknown> {
  // grok 1.0.77 answers -32602 when an http server omits headers (untagged enum McpServer). An empty list is accepted (measured 2027-01-01, b3/diag-mcp).
  return { type: "http", name: "gilb", url: gilb.url, headers: headerList(gilb.headers) };
}

const CLIENT = {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  clientInfo: { name: "gilb", title: "Gilb", version: "0" },
};

function agentArgv(launch: GrokLaunch, profilePath: string | null): string[] {
  const prefix = launch.prefix ? [...launch.prefix] : [];
  const args = [...prefix, "agent", "--no-leader", "--always-approve"];
  if (profilePath) args.push("--agent-profile", profilePath);
  args.push("stdio");
  return args;
}

function spawnGrok(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, platform: string): ChildProcess {
  return spawn(command, args, {
    cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    // Its own process group, so SIGTERM reaches what Grok started. Windows has no group kill here; the turn is refused before spawn.
    ...(platform === "win32" ? {} : { detached: true }),
  });
}

async function killGroup(pid: number | undefined, platform: string): Promise<void> {
  if (pid === undefined) return;
  const gone = (): boolean => {
    try {
      process.kill(platform === "win32" ? pid : -pid, 0);
      return false;
    } catch (e) {
      return errno(e) === "ESRCH";
    }
  };
  const signal = (sig: NodeJS.Signals) => {
    try {
      process.kill(platform === "win32" ? pid : -pid, sig);
    } catch {
      // Already gone, or not a group we may signal.
    }
  };
  if (gone()) return;
  signal("SIGTERM");
  const until = Date.now() + GROK_KILL_GRACE_MS;
  while (!gone() && Date.now() < until) await delay(25);
  if (gone()) return;
  signal("SIGKILL");
  const hard = Date.now() + 3000;
  while (!gone() && Date.now() < hard) await delay(25);
}

function pageError(noPaths: (text: string) => string, message: string): string {
  const text = `Grok: ${noPaths(message)}`;
  return text.length > ERROR_MAX ? text.slice(0, ERROR_MAX) : text;
}

/** The first stderr line with path tokens removed. "exited" when the line was empty or only a path. */
function whyLine(raw: string): string {
  const line = raw.split(/\r?\n/).map((s) => s.trim()).find((s) => s !== "") ?? "";
  const stripped = line.replace(/[A-Za-z]:\\[^\s]+/g, "").replace(/\/[^\s]+/g, "").replace(/\s+/g, " ").trim().replace(/[:\s]+$/, "");
  if (!stripped || stripped === "exited") return "exited";
  return stripped.slice(0, 200);
}

function dataMessage(data: unknown): string {
  if (typeof data === "string") return data;
  if (isRecord(data) && typeof data.message === "string") return data.message;
  return "";
}

function httpStatus(data: unknown): number | null {
  if (!isRecord(data)) return null;
  const n = data.http_status ?? data.status;
  return typeof n === "number" ? n : null;
}

function isRefused(message: string, data: unknown): boolean {
  const blob = `${message}\n${dataMessage(data)}`;
  if (httpStatus(data) === 403 && /permission-denied/i.test(blob)) return true;
  return /permission-denied/i.test(blob) && /\b403\b/.test(blob);
}

function isPlanLimit(message: string, data: unknown): boolean {
  const status = httpStatus(data);
  if (status === 429 || status === 402) return true;
  const blob = `${message}\n${dataMessage(data)}`;
  if (/\b429\b/.test(blob) || /\b402\b/.test(blob)) return true;
  return /rate limit/i.test(blob) || /usage limit/i.test(blob);
}

/**
 * Measured on grok 1.0.122, 2027-01-02: session/set_config_option for grok-9.9 returns
 * code -32602, message "Invalid params", data "unknown model id". A content-filter 403
 * says permission-denied and is not this.
 */
function isMissingModel(message: string, data: unknown): boolean {
  const blob = `${message}\n${dataMessage(data)}`;
  if (/permission-denied/i.test(blob)) return false;
  return /unknown model id/i.test(blob) || /model not found/i.test(blob);
}

function authKind(init: unknown): "ok" | "apiKey" | "none" {
  const root = isRecord(init) ? init : null;
  const meta = root && isRecord(root._meta) ? root._meta : null;
  const def = meta && typeof meta.defaultAuthMethodId === "string" ? meta.defaultAuthMethodId : "";
  if (/api[_-]?key/i.test(def)) return "apiKey";
  const methods = root && Array.isArray(root.authMethods) ? root.authMethods : [];
  const ids = methods.map((m) => (isRecord(m) && typeof m.id === "string" ? m.id : ""));
  if (ids.includes("cached_token") && def === "cached_token") return "ok";
  return "none";
}

function agentVersion(init: unknown): string | null {
  const meta = isRecord(init) && isRecord(init._meta) ? init._meta : null;
  const v = meta && typeof meta.agentVersion === "string" ? meta.agentVersion : "";
  return grokVersionOf(v);
}

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  missing: boolean;
}

function runOnce(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, platform: string, onChild?: (child: ChildProcess) => void): Promise<Ran> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnGrok(command, args, cwd, env, platform);
    } catch (e) {
      resolve({ code: null, stdout: "", stderr: "", timedOut: false, missing: errno(e) === "ENOENT" });
      return;
    }
    onChild?.(child);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const take = (into: string, chunk: Buffer | string) => (into + (typeof chunk === "string" ? chunk : chunk.toString("utf8"))).slice(-64_000);
    child.stdout?.on("data", (d: Buffer | string) => { stdout = take(stdout, d); });
    child.stderr?.on("data", (d: Buffer | string) => { stderr = take(stderr, d); });
    child.on("error", (e) => {
      resolve({ code: null, stdout, stderr, timedOut: false, missing: errno(e) === "ENOENT" });
    });
    const timer = setTimeout(() => {
      timedOut = true;
      void killGroup(child.pid, platform);
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, missing: false });
    });
  });
}

function blankProbe(signIn: GrokSignIn): GrokProbeResult {
  return { installed: false, version: null, supported: false, signIn, models: null };
}

function isolatedEnv(env: NodeJS.ProcessEnv, grokHome: string, platform: string, extraKeep: readonly string[] | undefined): NodeJS.ProcessEnv {
  const authPath = grokAuthPath(env, env.HOME || os.homedir());
  if (extraKeep) return grokChildEnv(env, { grokHome, authPath, platform, extraKeep });
  return grokChildEnv(env, { grokHome, authPath, platform });
}

/**
 * Status only. `grok --version` (10 s), `grok models` in the isolated env (20 s), then one child:
 * initialize (20 s) and session/new with no MCP server (20 s). No prompt, so it does not spend a model call.
 * `failed` is set only when a limit ran out or the child died, and that does not change the sign-in already read.
 */
export async function probeGrok(input: GrokProbeInput): Promise<GrokProbeResult> {
  const platform = input.platform ?? process.platform;
  const log = input.log ?? (() => {});
  if (platform === "win32") return { ...blankProbe("unknown"), reason: GROK_WINDOWS_MSG };
  const env = isolatedEnv(input.env, input.grokHome, platform, input.extraKeep);
  const prefix = input.launch.prefix ? [...input.launch.prefix] : [];
  const versionRun = await runOnce(input.launch.command, [...prefix, "--version"], input.cwd, env, VERSION_MS, platform, input.onChild);
  if (versionRun.missing) return { ...blankProbe("unknown"), reason: GROK_NOT_INSTALLED };
  if (versionRun.timedOut) return { ...blankProbe("unknown"), installed: true, failed: true };
  const version = grokVersionOf(`${versionRun.stdout}\n${versionRun.stderr}`);
  if (!version) return { ...blankProbe("unknown"), installed: true, reason: GROK_TOO_OLD };
  const supported = grokVersionAtLeast(version);
  if (!supported) return { installed: true, version, supported: false, signIn: "unknown", models: null, reason: GROK_TOO_OLD };
  const modelsRun = await runOnce(
    input.launch.command,
    [...prefix, "models", "--leader-socket", path.join(input.grokHome, "leader.sock")],
    input.cwd,
    env,
    STEP_MS,
    platform,
    input.onChild,
  );
  if (modelsRun.timedOut || modelsRun.missing) {
    return { installed: true, version, supported, signIn: "unknown", models: null, failed: true };
  }
  const signIn = grokSignIn(`${modelsRun.stdout}\n${modelsRun.stderr}`);
  if (signIn === "apiKey") return { installed: true, version, supported, signIn, models: null, reason: GROK_APIKEY_MSG };
  if (signIn === "none") return { installed: true, version, supported, signIn, models: null, reason: GROK_NONE_MSG };
  if (signIn === "unknown") return { installed: true, version, supported, signIn, models: null, reason: grokUnknownCliMsg(version) };
  let child: ChildProcess;
  try {
    child = spawnGrok(input.launch.command, agentArgv(input.launch, null), input.cwd, env, platform);
  } catch (e) {
    if (errno(e) === "ENOENT") return { installed: false, version, supported, signIn, models: null, reason: GROK_NOT_INSTALLED };
    return { installed: true, version, supported, signIn, models: null, failed: true };
  }
  input.onChild?.(child);
  const rpc = new GrokRpc(child);
  let failed = false;
  let probeSession = "";
  try {
    const init = await rpc.request("initialize", CLIENT, STEP_MS);
    const created = await rpc.request("session/new", { cwd: input.cwd, mcpServers: [] }, STEP_MS);
    const createdRow = isRecord(created) ? created : {};
    probeSession = typeof createdRow.sessionId === "string" ? createdRow.sessionId : "";
    const parsed = parseGrokModels(created);
    const anyModel = input.anyModel === true;
    const models = parsed ? parsed.filter((m) => grokModelAllowed(m.id, { anyModel })) : null;
    log(`grok probe version=${version} models=${models ? models.length : 0} init=${agentVersion(init) ?? "none"}`);
    if (!models || models.length === 0) {
      return { installed: true, version, supported, signIn, models: models ?? [], reason: GROK_NO_MODEL_MSG };
    }
    return { installed: true, version, supported, signIn, models };
  } catch (e) {
    failed = true;
    const kind = e instanceof GrokCallError ? e.kind : "exit";
    log(`grok probe failed kind=${kind}`);
    if (kind === "exit") {
      const why = whyLine(rpc.exitLine());
      if (why !== "exited") return { installed: true, version, supported, signIn, models: null, failed: true, reason: `Grok: ${why}` };
    }
    if (kind === "timeout" || kind === "exit" || kind === "line") {
      return { installed: true, version, supported, signIn, models: null, failed: true };
    }
    return { installed: true, version, supported, signIn, models: null, reason: GROK_UNREADABLE_MSG };
  } finally {
    if (probeSession) removeGrokSession(input.grokHome, probeSession);
    if (!rpc.hasExited()) await killGroup(child.pid, platform);
    else if (failed) await killGroup(child.pid, platform);
  }
}

function permissionChoice(params: Record<string, unknown>, allow: boolean): Record<string, unknown> {
  const options = Array.isArray(params.options) ? params.options : [];
  const want = allow ? /allow-once|allow_once/i : /reject-once|reject_once/i;
  const found = options.find((o) => isRecord(o) && want.test(`${typeof o.optionId === "string" ? o.optionId : ""} ${typeof o.kind === "string" ? o.kind : ""}`));
  const optionId = isRecord(found) && typeof found.optionId === "string" ? found.optionId : (allow ? "allow-once" : "reject-once");
  return { outcome: { outcome: "selected", optionId } };
}

/**
 * stopReason `end_turn` and `cancelled` were measured. `max_tokens`, `max_turn_requests` and `refusal` were not
 * seen on grok 1.0.77, 2027-01-01. HTTP 403 permission-denied was measured. HTTP 429 and 402 were not.
 */
function textOfStop(stop: string, after: string, before: string): { answer?: string; error?: string } {
  const answer = after.trim() || before.trim();
  if (stop === "end_turn") return answer ? { answer } : { error: GROK_NO_ANSWER_MSG };
  if (stop === "cancelled") return { error: GROK_NO_ANSWER_MSG };
  if (stop === "refusal") return { error: GROK_REFUSED_MSG };
  if (stop === "max_tokens" || stop === "max_turn_requests") return answer ? { answer } : { error: GROK_NO_ANSWER_MSG };
  if (stop === "") return { error: GROK_NO_ANSWER_MSG };
  return { error: grokUnknownStopMsg(stop) };
}

/**
 * One chat turn. Resolves; it does not reject. The child is always stopped before this returns.
 */
export async function runGrokTurn(input: GrokTurnInput): Promise<GrokTurnResult> {
  const platform = input.platform ?? process.platform;
  const wall = Date.now();
  let rounds = 0;
  let roundOpen = false;
  let diagEnded = false;
  const say = (line: string): void => { try { input.diag?.(line); } catch { /* a diag line never stops the turn */ } };
  const diagFinish = (): void => {
    if (diagEnded) return;
    diagEnded = true;
    say(`grok diag end rounds=${rounds} total=${Math.max(0, Date.now() - wall)}`);
  };
  const openRound = (): void => { if (!roundOpen) { roundOpen = true; rounds += 1; } };
  const closeRound = (): void => { roundOpen = false; };
  const empty = (error: string, extra: Partial<GrokTurnResult> = {}): GrokTurnResult => ({ sessionId: "", model: "", error, ...extra });
  if (platform === "win32") { diagFinish(); return empty(GROK_WINDOWS_MSG); }
  const env = isolatedEnv(input.env, input.grokHome, platform, input.extraKeep);
  let child: ChildProcess;
  try {
    child = spawnGrok(input.launch.command, agentArgv(input.launch, input.profilePath), input.cwd, env, platform);
  } catch (e) {
    diagFinish();
    if (errno(e) === "ENOENT") return empty(GROK_NOT_INSTALLED);
    return empty(pageError(input.noPaths, e instanceof Error ? e.message : "could not start"));
  }
  input.onChild(child);
  const rpc = new GrokRpc(child);
  let sessionId: string | null = null;
  let model = "";
  let cancelled = false;
  const started = Date.now();
  let lastLine = started;
  const handle: GrokCancelHandle = {
    sessionId: null,
    pid: child.pid ?? null,
    cancel: () => { cancelled = true; },
    touch: () => { lastLine = Date.now(); },
  };
  if (input.hold) input.hold.current = handle;
  rpc.setActivity(() => { lastLine = Date.now(); });
  let lineTooLong = false;
  rpc.setLineTooLong(() => { lineTooLong = true; });
  const allowedIds = new Set<string>();
  const openTools = new Set<string>();
  let before = "";
  let after = "";
  let lastText = "";
  let sawTool = false;
  let toolsCheckedLater = false;
  let toolsMissingLogged = false;
  let expectFileLater = false;
  // A box, so a value set from the notification callback is still visible after an await.
  const guard: { current: GrokTurnResult | null } = { current: null };

  const noteTools = (names: string[] | null, model: string) => {
    input.onStatus({ tools: names, model });
  };
  const toolAt = new Map<string, { name: string; at: number }>();
  let promptAt = 0;
  let textLogged = false;
  const shownTool = (update: Record<string, unknown>): string => {
    const title = typeof update.title === "string" ? update.title : "";
    const name = calledName(update) || metaToolName(update) || title || "tool";
    const clean = name.replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 64);
    return clean || "tool";
  };

  const guardUpdate = (update: Record<string, unknown>): void => {
    const kind = update.sessionUpdate;
    if (kind === "agent_message_chunk") {
      const text = chunkText(update);
      if (text && promptAt > 0) {
        if (!textLogged) {
          textLogged = true;
          say(`grok diag text ms=${Math.max(0, Date.now() - promptAt)}`);
        }
        openRound();
      }
      if (sawTool) after += text;
      else before += text;
      return;
    }
    if (kind === "agent_thought_chunk") return;
    if (kind !== "tool_call" && kind !== "tool_call_update") return;
    const segment = (sawTool ? after : before).trim();
    if (segment) lastText = segment;
    sawTool = true;
    after = "";
    const decision = grokToolAllowed(update, allowedIds);
    if (decision.ok && decision.id) {
      allowedIds.add(decision.id);
      if (toolOver(update)) openTools.delete(decision.id);
      else openTools.add(decision.id);
    }
    if (!decision.ok) {
      input.log(`grok guard name=${decision.name ?? "tool"}`);
      guard.current = { sessionId: sessionId ?? "", model: "", error: GROK_GUARD_MSG, bridgeRefused: true };
    }
    const callId = typeof update.toolCallId === "string" ? update.toolCallId : "";
    if (callId) {
      if (!toolAt.has(callId)) {
        openRound();
        toolAt.set(callId, { name: shownTool(update), at: Date.now() });
      }
      if (toolOver(update)) {
        const rec = toolAt.get(callId);
        say(`grok diag tool name=${rec?.name ?? shownTool(update)} ms=${rec ? Math.max(0, Date.now() - rec.at) : 0}`);
        toolAt.delete(callId);
        closeRound();
      }
    }
  };

  const readToolFile = (): "pair" | "bad" | "missing" => {
    if (!sessionId || toolsCheckedLater) return toolsCheckedLater ? "pair" : "missing";
    const names = grokToolsOfSession(input.grokHome, sessionId);
    if (names === null) return "missing";
    toolsCheckedLater = true;
    if (!samePair(names)) {
      input.log(`grok tools count=${names.length}`);
      guard.current = { sessionId, model: "", error: GROK_LIMITS_MSG, bridgeRefused: true };
      return "bad";
    }
    return "pair";
  };
  const noteMissing = (): void => {
    if (toolsMissingLogged || !sessionId) return;
    toolsMissingLogged = true;
    input.log(`grok tools file absent session=${sessionId}`);
  };

  rpc.onNotification((method, params) => {
    if (method !== "session/update") return;
    const update = isRecord(params.update) ? params.update : null;
    if (!update) return;
    const kind = update.sessionUpdate;
    if (!toolsCheckedLater && sessionId && (kind === "tool_call" || kind === "tool_call_update")) {
      if (readToolFile() === "bad") return;
    }
    guardUpdate(update);
  });
  rpc.onServerRequest((method, id, params) => {
    if (method !== "session/request_permission") {
      rpc.respondError(id, -32601, "Method not found");
      return;
    }
    const call = isRecord(params.toolCall) ? params.toolCall : {};
    const decision = grokToolAllowed(call, allowedIds);
    if (decision.ok && decision.id) allowedIds.add(decision.id);
    if (!decision.ok) input.log(`grok permission reject name=${decision.name ?? "tool"}`);
    rpc.respond(id, permissionChoice(params, decision.ok));
  });

  const silenceMs = () => (openTools.size > 0 ? input.limits.idleMs * TOOL_IDLE_FACTOR : input.limits.idleMs);
  const wantStop = (): "cancel" | "idle" | "line" | "guard" | null => {
    if (cancelled || input.isCancelled()) return "cancel";
    if (lineTooLong || rpc.lineTooLong()) return "line";
    if (guard.current) return "guard";
    if (Date.now() - started >= input.limits.turnMaxMs) return "idle";
    if (Date.now() - lastLine >= silenceMs()) return "idle";
    return null;
  };

  // One shared stop. Stop during initialize, or during the prompt, both send session/cancel once, wait, then end the group.
  let stopPromise: Promise<void> | null = null;
  function finishCancel(): Promise<void> {
    if (stopPromise) return stopPromise;
    stopPromise = (async () => {
      if (sessionId) {
        try { rpc.notify("session/cancel", { sessionId }); } catch { /* the pipe may already be closed */ }
        await delay(CANCEL_WAIT_MS);
      }
      await killGroup(child.pid, platform);
    })();
    return stopPromise;
  }
  const cancelTimer = setInterval(() => {
    if ((cancelled || input.isCancelled()) && !stopPromise) void finishCancel();
  }, 50);
  if (typeof cancelTimer.unref === "function") cancelTimer.unref();

  let initDone = false;
  try {
    if (wantStop() === "cancel") {
      await finishCancel();
      return empty(GROK_NO_ANSWER_MSG);
    }
    if (rpc.spawnError() === "ENOENT") return empty(GROK_NOT_INSTALLED);
    const init = await rpc.request("initialize", CLIENT, STEP_MS);
    initDone = true;
    const version = agentVersion(init);
    if (!version || !grokVersionAtLeast(version)) {
      input.log(`grok version=${version ?? "none"}`);
      return empty(GROK_TOO_OLD);
    }
    const auth = authKind(init);
    if (auth === "apiKey") return empty(GROK_APIKEY_MSG, { signInRefused: true });
    if (auth === "none") return empty(GROK_NONE_MSG, { signInRefused: true });
    const base: Record<string, unknown> = { cwd: input.cwd, mcpServers: [gilbServer(input.gilb)] };
    base._meta = { systemPromptOverride: input.system };
    let created: unknown;
    if (input.resumeSessionId) {
      try {
        created = await rpc.request("session/resume", { ...base, sessionId: input.resumeSessionId }, STEP_MS);
      } catch (e) {
        if (e instanceof GrokCallError && e.kind === "rpc") {
          input.log(`grok resume code=${e.code ?? 0}`);
          return { sessionId: input.resumeSessionId, model: "", error: GROK_RESUME_MSG, resumeFailed: true };
        }
        throw e;
      }
    } else {
      created = await rpc.request("session/new", base, STEP_MS);
    }
    const createdRow = isRecord(created) ? created : {};
    sessionId = typeof createdRow.sessionId === "string" && createdRow.sessionId ? createdRow.sessionId : (input.resumeSessionId ?? "");
    handle.sessionId = sessionId;
    if (!sessionId) return empty(pageError(input.noPaths, "session id missing"));
    model = currentOf(created, "model");
    let latest: unknown = created;
    const setOption = async (configId: string, value: string): Promise<{ ok: true } | { ok: false; error: GrokCallError | null }> => {
      try {
        latest = await rpc.request("session/set_config_option", { sessionId, configId, value }, STEP_MS);
      } catch (e) {
        if (e instanceof GrokCallError && e.kind === "rpc") return { ok: false, error: e };
        throw e;
      }
      return currentOf(latest, configId) === value ? { ok: true } : { ok: false, error: null };
    };
    const allow = { anyModel: input.anyModel };
    if (input.model !== undefined && !grokModelAllowed(input.model, allow)) return { sessionId, model, error: GROK_MODEL_MSG };
    const chosen = input.model ?? chooseGrokModel(parseGrokModels(created), allow);
    if (input.model === undefined && !chosen) return { sessionId, model, error: GROK_NO_MODEL_MSG };
    if (chosen && chosen !== model) {
      const set = await setOption("model", chosen);
      if (!set.ok) {
        const named = set.error && isMissingModel(set.error.message, set.error.data) && MODEL_ID_RE.test(chosen) ? grokMissingModelMsg(chosen) : "";
        return { sessionId, model: chosen, error: named || GROK_MODEL_MSG };
      }
      model = currentOf(latest, "model");
    }
    if (input.effort !== undefined) {
      const supported = parseGrokModels(latest)?.find((m) => m.id === model)?.efforts ?? [];
      const picked = input.clampEffort
        ? input.clampEffort(input.effort, supported)
        : (supported.includes(input.effort) ? input.effort : undefined);
      if (picked && picked !== currentOf(latest, "reasoning_effort")) {
        if (!MODEL_ID_RE.test(picked)) return { sessionId, model, error: GROK_MODEL_MSG };
        const set = await setOption("reasoning_effort", picked);
        if (!set.ok) return { sessionId, model, error: GROK_MODEL_MSG };
      }
    }
    say(`grok diag ready ms=${Math.max(0, Date.now() - wall)}`);
    // The file is absent until a prompt has run (measured, b2/when.json), so a fresh session is checked on the first update.
    // A file already on disk from an earlier turn is checked here, before any prompt.
    const early = grokToolsOfSession(input.grokHome, sessionId);
    if (early !== null && !samePair(early)) {
      input.log(`grok tools count=${early.length}`);
      noteTools(early, model);
      return { sessionId, model, error: GROK_LIMITS_MSG, bridgeRefused: true };
    }
    if (early === null) {
      expectFileLater = true;
      toolsMissingLogged = false;
    } else {
      toolsCheckedLater = true;
    }
    noteTools(early, model);
    const blocks: Record<string, unknown>[] = [];
    for (const image of input.images) {
      if (typeof image.mediaType === "string" && image.mediaType && typeof image.data === "string" && image.data) {
        blocks.push({ type: "image", mimeType: image.mediaType, data: image.data });
      }
    }
    // Measured on grok 1.0.122: a text block is the prompt. Request _meta.verbatim, block _meta,
    // annotations, a verbatim field, x.ai/verbatim, session _meta.verbatim, and `grok --verbatim`
    // (on `agent` and on headless `-p`) all finish /context locally, with no assistant text.
    // The person's words are sent unchanged. No prompt-block field was found that makes a built-in
    // slash command reach the model.
    blocks.push({ type: "text", text: input.prompt });
    promptAt = Date.now();
    const promptP = rpc.request("session/prompt", { sessionId, prompt: blocks }, input.limits.turnMaxMs);
    const watchdog = new Promise<never>((_resolve, reject) => {
      const timer = setInterval(() => {
        const why = wantStop();
        if (!why) return;
        clearInterval(timer);
        reject(new GrokCallError(why, why === "line" ? "line" : why === "cancel" ? "exit" : "timeout"));
      }, 50);
      void promptP.then(() => clearInterval(timer), () => clearInterval(timer));
    });
    let result: unknown;
    try {
      result = await Promise.race([promptP, watchdog]);
    } catch (e) {
      const stopped = guard.current;
      if (stopped) {
        await killGroup(child.pid, platform);
        return { sessionId, model, error: stopped.error ?? GROK_GUARD_MSG, bridgeRefused: true };
      }
      if (e instanceof GrokCallError && (e.message === "cancel" || cancelled || input.isCancelled())) {
        await finishCancel();
        return { sessionId, model, error: GROK_NO_ANSWER_MSG };
      }
      if (e instanceof GrokCallError && (e.kind === "line" || e.message === "line")) {
        await killGroup(child.pid, platform);
        return { sessionId, model, error: GROK_LINE_MSG, bridgeRefused: true };
      }
      if (e instanceof GrokCallError && (e.message === "idle" || (e.kind === "timeout" && e.message === "idle"))) {
        await killGroup(child.pid, platform);
        return { sessionId, model, error: GROK_IDLE_MSG };
      }
      throw e;
    }
    const stopped = guard.current;
    if (stopped) return { sessionId, model, error: stopped.error ?? GROK_GUARD_MSG, bridgeRefused: true };
    if (!toolsCheckedLater) {
      const seen = readToolFile();
      if (seen === "bad" || guard.current) return { sessionId, model, error: GROK_LIMITS_MSG, bridgeRefused: true };
      if (seen === "missing") noteMissing();
    }
    const stop = isRecord(result) && typeof result.stopReason === "string" ? result.stopReason : "";
    const usage = usageOf(result);
    const spoken = textOfStop(stop, after, lastText || before);
    const out: GrokTurnResult = { sessionId, model };
    if (spoken.answer !== undefined) out.answer = spoken.answer;
    if (spoken.error !== undefined) out.error = spoken.error;
    if (usage) out.usage = usage;
    const window = parseGrokModels(latest)?.find((m) => m.id === model)?.contextTokens;
    if (window !== undefined) out.contextTokens = window;
    input.log(`grok end stop=${stop || "none"} ms=${Date.now() - started}`);
    return out;
  } catch (e) {
    if (cancelled || input.isCancelled()) {
      await finishCancel();
      return { sessionId: sessionId ?? "", model: "", error: GROK_NO_ANSWER_MSG };
    }
    if (e instanceof GrokCallError && e.kind === "exit" && e.message === "ENOENT") {
      return empty(GROK_NOT_INSTALLED);
    }
    if (e instanceof GrokCallError && e.kind === "rpc" && isRefused(e.message, e.data)) {
      return { sessionId: sessionId ?? "", model: "", error: GROK_REFUSED_MSG };
    }
    if (e instanceof GrokCallError && e.kind === "rpc" && isPlanLimit(e.message, e.data)) {
      return { sessionId: sessionId ?? "", model: "", error: GROK_PLAN_LIMIT_MSG };
    }
    if (e instanceof GrokCallError && e.kind === "rpc" && isMissingModel(e.message, e.data) && MODEL_ID_RE.test(model)) {
      return { sessionId: sessionId ?? "", model, error: grokMissingModelMsg(model) };
    }
    if (e instanceof GrokCallError && e.kind === "line") {
      return { sessionId: sessionId ?? "", model: "", error: GROK_LINE_MSG, bridgeRefused: true };
    }
    if (e instanceof GrokCallError && (e.kind === "timeout" || e.kind === "exit")) {
      const why = e.kind === "timeout" || initDone ? "exited" : whyLine(rpc.exitLine());
      return { sessionId: sessionId ?? "", model: "", error: e.kind === "timeout" ? GROK_IDLE_MSG : pageError(input.noPaths, why) };
    }
    const message = e instanceof Error ? e.message : "the request failed";
    return { sessionId: sessionId ?? "", model: "", error: pageError(input.noPaths, message) };
  } finally {
    diagFinish();
    clearInterval(cancelTimer);
    if (expectFileLater && !toolsCheckedLater && sessionId && grokToolsOfSession(input.grokHome, sessionId) === null) noteMissing();
    if (input.hold) input.hold.current = null;
    try { child.stdin?.end(); } catch { /* already closed */ }
    if (stopPromise) await stopPromise;
    await killGroup(child.pid, platform);
  }
}

/** Asks the running turn to stop. That turn sends `session/cancel`, waits one second, then ends the process group. */
export async function cancelGrokTurn(handle: GrokCancelHandle): Promise<void> {
  handle.cancel();
}
