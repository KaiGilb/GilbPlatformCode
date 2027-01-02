/**
 * The locked box a Grok code turn's commands run in. sandbox-exec enforces it. Nothing here is wired into the bridge.
 *
 * The one-file build inlines a module only when bridge.ts already imports it. This file stays out of that build until then.
 * The file-tool helper is the string HELPER_JS. The built bridge.mjs has no sibling files to exec.
 * The supervisor is the string SUPERVISOR_PL, run by /usr/bin/perl, for the same reason. A Mac without a compiler can still start it.
 *
 * The bridge passes these, from the functions named. This file does not import bridge.ts.
 * - folder, tempDir, cacheDir: the turn folder, its temp folder, and its .npm-cache (temp and cache inside the folder).
 * - denyRead: credentialPlaces(home, platform, claudeConfigDir), protectedPlaces, bridgeLogPlaces, the state dir,
 *   the person's GROK_HOME, the auth file's real path, the bridge's private grok home, and each codexExtraDeny name joined to the home.
 * - denyWrite: state and grant paths that must not be written (protectedPlaces / the grant store). The .git and tool-dir denies are built in.
 * - denyLocalPorts: the port the bridge bound (DEFAULT_PORT or that listen), plus any preview port it still holds.
 * - allowReadHome: only a tool path a measurement shows must stay readable. It cannot reopen a denyRead path.
 *
 * Measured on macOS 26.5.1: the last matching rule wins. A later deny beats an earlier allow, and a later allow beats an earlier deny.
 * A repeated bare (allow file-read*) does not override a deny. /tmp is a symlink; a rule on /tmp matches nothing, a rule on /private/tmp matches both.
 * A hard link is the same inode under an allowed path, so the outside file's own deny does not cover it. file-link stops a new link.
 * A literal write deny on the inside path, placed last, stops a link that is already there.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { homedir, release, tmpdir } from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";

export const BOX_UNAVAILABLE = "Code with Grok is not available on this system yet.";

/** Shown when a turn asks to clone or init. Both measured ways left a hook or a config entry that runs a program, or the clone did not finish. */
export const GIT_CLONE_REFUSED = "A clone cannot both finish and leave .git unwritable, so the box refuses every write under .git. git clone and git init stop. Download the archive of a pinned commit instead.";

/**
 * More outside-link names than this and sandbox-exec does not start in time.
 * Measured here: 1,000 extra lines about 0.1 s, 8,000 lines 7 s, 30,000 lines still running at 20 s.
 */
export const OUTSIDE_LINK_CAP = 1000;

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** Names kept, the same list codexCodeChildEnv starts from (CODEX_ENV_KEEP). A name that matches SECRET_NAME is still dropped. */
const ENV_KEEP = [
  "PATH", "HOME", "CODEX_HOME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "USER", "LOGNAME", "SHELL",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "NVM_DIR", "VOLTA_HOME", "PNPM_HOME", "TERM",
] as const;

/** Subfolders of the turn's .npm-cache, the same map as codexToolCacheEnv. */
const TOOL_CACHE: Readonly<Record<string, string>> = {
  PIP_CACHE_DIR: "pip",
  COREPACK_HOME: "corepack",
  YARN_CACHE_FOLDER: "yarn",
  pnpm_config_store_dir: "pnpm-store",
  pnpm_config_cache_dir: "pnpm-cache",
  BUN_INSTALL_CACHE_DIR: "bun",
  GOCACHE: "go-build",
  GOMODCACHE: "go-mod",
  DENO_DIR: "deno",
  CARGO_HOME: "cargo",
};

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|AUTH/i;
const SECRET_PREFIX = /^(?:XAI_|GROK_|ANTHROPIC_|OPENAI_)/i;
const CONTROL = /[\u0000-\u001f\u007f]/;

export interface BoxProfileInput {
  folder: string;
  tempDir: string;
  cacheDir: string;
  denyRead: readonly string[];
  denyWrite: readonly string[];
  /** Extra home paths that stay readable. A path inside denyRead is ignored: the secret deny is last. */
  allowReadHome?: readonly string[];
  /** Local TCP ports the command must not connect to, bind, or accept. */
  denyLocalPorts: readonly number[];
  platform?: string;
}

export interface BoxProfileOk {
  ok: true;
  text: string;
  realFolder: string;
  realTemp: string;
  realCache: string;
}

export interface BoxFail {
  ok: false;
  reason: string;
}

export type BoxProfileResult = BoxProfileOk | BoxFail;

export interface BoxEnvInput {
  folder: string;
  tempDir: string;
  cacheDir: string;
}

export interface RunInBoxInput {
  profile: string;
  argv: readonly string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
  platform?: string;
}

export interface RunInBoxOk {
  ok: true;
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
}

export type RunInBoxResult = RunInBoxOk | BoxFail;

export type SelfTestResult = { ok: true; fromCache: boolean } | BoxFail;

/** Quote a path for a sandbox profile string. JSON escaping matches the profile language for \\ and \". */
function sbQuote(s: string): string {
  return JSON.stringify(s);
}

function unavailable(platform: string): boolean {
  return platform !== "darwin";
}

/** Real path, with a missing tail reattached. /tmp/missing becomes /private/tmp/missing. */
export function realPath(p: string): string | null {
  if (typeof p !== "string" || p.length === 0 || p.includes("\0")) return null;
  const abs = path.resolve(p);
  const missing: string[] = [];
  let cur = abs;
  for (let i = 0; i < 64; i++) {
    try {
      const real = realpathSync(cur);
      return missing.length === 0 ? real : path.join(real, ...missing.reverse());
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") return null;
      const parent = path.dirname(cur);
      if (parent === cur) return null;
      missing.push(path.basename(cur));
      cur = parent;
    }
  }
  return null;
}

function inside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);
}

function odd(p: string): boolean {
  return CONTROL.test(p);
}

function ancestors(dir: string): string[] {
  const out: string[] = [];
  let cur = dir;
  for (let i = 0; i < 64; i++) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    out.push(parent);
    cur = parent;
  }
  return out;
}

/**
 * Inside names of a file that also has a name outside the folder.
 * A file whose every name is inside the folder is not a way out (pnpm's links) and is left writable.
 */
function outsideHardLinks(folder: string): string[] | BoxFail {
  const groups = new Map<string, { nlink: number; names: string[] }>();
  const stack = [folder];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) break;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return { ok: false, reason: "The folder could not be listed, so the box will not start." };
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!ent.isFile()) continue;
      try {
        const st = lstatSync(full);
        if (st.isSymbolicLink() || !st.isFile()) continue;
        if (st.nlink <= 1) continue;
        const key = `${st.dev}:${st.ino}`;
        const group = groups.get(key);
        if (group) group.names.push(full);
        else groups.set(key, { nlink: st.nlink, names: [full] });
      } catch {
        return { ok: false, reason: "The folder could not be listed, so the box will not start." };
      }
    }
  }
  const out: string[] = [];
  for (const group of groups.values()) {
    if (group.names.length < group.nlink) out.push(...group.names);
  }
  if (out.length > OUTSIDE_LINK_CAP) {
    return { ok: false, reason: "This folder has too many hard links to files outside it, so the box will not start." };
  }
  return out;
}

function pushUnique(list: string[], value: string): void {
  if (!list.includes(value)) list.push(value);
}

/**
 * The sandbox-exec profile. On anything but macOS this is a refusal, not a profile.
 * Write allows come first and the hook, config, tool-dir and hard-link denies come last, because the last match wins.
 */
export function buildBoxProfile(input: BoxProfileInput): BoxProfileResult {
  const platform = input.platform ?? process.platform;
  if (unavailable(platform)) return { ok: false, reason: BOX_UNAVAILABLE };
  if (!existsSync(SANDBOX_EXEC)) return { ok: false, reason: "sandbox-exec is not on this Mac, so Code with Grok cannot start." };

  const folder = realPath(input.folder);
  const temp = realPath(input.tempDir);
  const cache = realPath(input.cacheDir);
  if (!folder || !temp || !cache) return { ok: false, reason: "A folder path could not be resolved, so the box will not start." };
  if (odd(folder) || odd(temp) || odd(cache) || odd(input.folder) || odd(input.tempDir) || odd(input.cacheDir)) {
    return { ok: false, reason: "This path contains a newline or another control character, so the box will not use it." };
  }
  let folderStat;
  try {
    folderStat = lstatSync(folder);
  } catch {
    return { ok: false, reason: "The folder does not exist, so the box will not start." };
  }
  if (!folderStat.isDirectory() || folderStat.isSymbolicLink()) return { ok: false, reason: "The folder is not a directory, so the box will not start." };
  if (folder === "/" || folder === "/private") return { ok: false, reason: "The folder is too broad, so the box will not start." };
  if (!inside(temp, folder) || temp === folder) return { ok: false, reason: "The temporary folder has to be inside the project folder." };
  if (!inside(cache, folder) || cache === folder) return { ok: false, reason: "The cache folder has to be inside the project folder." };

  const denyRead: string[] = [];
  for (const raw of input.denyRead) {
    if (typeof raw !== "string" || odd(raw)) return { ok: false, reason: "A place the box must not read could not be resolved, so the box will not start." };
    const real = realPath(raw);
    if (!real || odd(real)) return { ok: false, reason: "A place the box must not read could not be resolved, so the box will not start." };
    if (inside(folder, real) || folder === real) return { ok: false, reason: "The folder is inside a place the box must not read, so the box will not start." };
    pushUnique(denyRead, real);
  }
  const denyWrite: string[] = [];
  for (const raw of input.denyWrite) {
    if (typeof raw !== "string" || odd(raw)) return { ok: false, reason: "A place the box must not write could not be resolved, so the box will not start." };
    const real = realPath(raw);
    if (!real || odd(real)) return { ok: false, reason: "A place the box must not write could not be resolved, so the box will not start." };
    pushUnique(denyWrite, real);
  }
  const ports: number[] = [];
  for (const port of input.denyLocalPorts) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, reason: "A bridge port was not a TCP port, so the box will not start." };
    if (!ports.includes(port)) ports.push(port);
  }

  const parent = path.dirname(folder);
  const home = realPath(homedir());
  // Denying the home itself would hide node and the person's tools. Credential places stay denied below.
  const denyParent = !home || parent !== home;
  const links = outsideHardLinks(folder);
  if (!Array.isArray(links)) return links;

  // Same-inode files: a hard link of a denied file stays unreadable under its inside name.
  const secretInodes = new Set<string>();
  for (const place of denyRead) {
    try {
      const st = lstatSync(place);
      if (st.isFile()) secretInodes.add(`${st.dev}:${st.ino}`);
    } catch {
      /* the place may not exist yet; the path deny still stands */
    }
  }
  const secretLinks: string[] = [];
  for (const file of links) {
    try {
      const st = lstatSync(file);
      if (secretInodes.has(`${st.dev}:${st.ino}`)) secretLinks.push(file);
    } catch {
      return { ok: false, reason: "The folder could not be listed, so the box will not start." };
    }
  }

  const readHome: string[] = [];
  for (const raw of input.allowReadHome ?? []) {
    if (typeof raw !== "string" || odd(raw)) return { ok: false, reason: "A home path to keep readable could not be resolved, so the box will not start." };
    const real = realPath(raw);
    if (!real || odd(real)) return { ok: false, reason: "A home path to keep readable could not be resolved, so the box will not start." };
    if (denyRead.some((d) => inside(real, d) || real === d)) continue;
    pushUnique(readHome, real);
  }

  const lines: string[] = [
    "(version 1)",
    "(deny default)",
    "(allow process-exec)",
    "(allow process-fork)",
    // same-sandbox: a command can signal and see its own children. Another box and an outside process stay denied by the default.
    "(allow signal (target same-sandbox))",
    "(allow process-info* (target same-sandbox))",
    "(allow file-map-executable)",
    "(allow file-ioctl)",
    "(allow sysctl-read)",
    "(allow ipc-posix-shm)",
    // AF_SYSTEM only. A blanket system-socket is not a unix socket, and unix sockets are named below.
    "(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))",
    "(allow pseudo-tty)",
    "(allow file-read* file-write* file-ioctl (literal \"/dev/ptmx\"))",
    "(allow file-ioctl (regex #\"^/dev/ttys[0-9]+\"))",
    "(allow file-read* file-write* (regex #\"^/dev/ttys[0-9]+\"))",
    "(allow file-read* file-write* (subpath \"/dev/fd\"))",
    "(allow file-read* file-write* (literal \"/dev/tty\"))",
    // Mach lookups are denied by the default. These are the names node, npm, git, python3 and curl needed on this Mac, taken from Codex's seatbelt list and measured.
    "(allow mach-lookup",
    "  (global-name \"com.apple.system.opendirectoryd.libinfo\")",
    "  (global-name \"com.apple.system.opendirectoryd.membership\")",
    "  (global-name \"com.apple.bsd.dirhelper\")",
    "  (global-name \"com.apple.cfprefsd.agent\")",
    "  (global-name \"com.apple.cfprefsd.daemon\")",
    "  (global-name \"com.apple.PowerManagement.control\")",
    "  (global-name \"com.apple.networkd\")",
    "  (global-name \"com.apple.ocspd\")",
    "  (global-name \"com.apple.trustd.agent\")",
    "  (global-name \"com.apple.trustd\")",
    "  (global-name \"com.apple.SystemConfiguration.DNSConfiguration\")",
    "  (global-name \"com.apple.SystemConfiguration.configd\")",
    "  (global-name \"com.apple.logd\")",
    "  (global-name \"com.apple.diagnosticd\"))",
    "(deny appleevent-send)",
    // IP only, plus the resolver's socket and unix sockets inside the folder. Docker's socket and the SSH agent stay out.
    "(allow network-outbound (remote tcp \"*:*\"))",
    "(allow network-outbound (remote udp \"*:*\"))",
    "(allow network-inbound (local tcp \"*:*\"))",
    "(allow network-inbound (local udp \"*:*\"))",
    "(allow network-bind (local tcp \"*:*\"))",
    "(allow network-bind (local udp \"*:*\"))",
    "(allow network-outbound (literal \"/private/var/run/mDNSResponder\"))",
    `(allow network-outbound (subpath ${sbQuote(folder)}))`,
    `(allow network-bind (subpath ${sbQuote(folder)}))`,
    `(allow network-inbound (subpath ${sbQuote(folder)}))`,
  ];
  for (const port of ports) {
    // Last match wins, so these denies come after the IP allows. localhost covers 127.0.0.1, ::1 and the name.
    lines.push(`(deny network-outbound (remote tcp "localhost:${port}"))`);
    lines.push(`(deny network-outbound (remote udp "localhost:${port}"))`);
    lines.push(`(deny network-outbound (remote ip "localhost:${port}"))`);
    lines.push(`(deny network-bind (local tcp "localhost:${port}"))`);
    lines.push(`(deny network-inbound (local tcp "localhost:${port}"))`);
  }
  lines.push("(allow file-read*)");
  lines.push("(deny file-read* file-write* (regex #\"^/dev/r?disk\"))");
  if (denyParent) lines.push(`(deny file-read* (subpath ${sbQuote(parent)}))`);
  lines.push(`(allow file-read* (subpath ${sbQuote(folder)}))`);
  // Metadata only, so getcwd and git's walk of parents work. Listing and reading siblings stay on the deny above.
  if (denyParent) lines.push(`(allow file-read-metadata (subpath ${sbQuote(parent)}))`);
  for (const home of readHome) lines.push(`(allow file-read* (subpath ${sbQuote(home)}))`);
  // literal matches the path itself; subpath matches everything under a directory. A file needs the literal (measured).
  for (const place of denyRead) {
    lines.push(`(deny file-read* (literal ${sbQuote(place)}))`);
    lines.push(`(deny file-read* (subpath ${sbQuote(place)}))`);
  }
  for (const file of secretLinks) lines.push(`(deny file-read* (literal ${sbQuote(file)}))`);
  // /dev/null is the one write outside the folder. git status opens it for writing (measured: without this, git exits 128).
  lines.push('(allow file-write* (literal "/dev/null"))');
  lines.push('(allow file-write* (subpath "/dev/fd"))');
  lines.push('(allow file-write* (literal "/dev/tty"))');
  lines.push(`(allow file-write* (subpath ${sbQuote(folder)}))`);
  // Last write rules. Regexes are separate rules: two filters on one rule are ANDed.
  // #"..." is the whole regex token. A # after the closing quote is a different token and the profile does not compile.
  // /\.git($|/) is every write under a .git directory, at any depth, including modules, HEAD, refs and objects.
  const writeRegex = [
    '#"/\\.git($|/)"',
    '#"/\\.grok($|/)"',
    '#"/\\.claude($|/)"',
    '#"/\\.codex($|/)"',
    '#"/\\.cursor($|/)"',
    '#"/\\.mcp\\.json$"',
  ];
  for (const re of writeRegex) lines.push(`(deny file-write* (regex ${re}))`);
  for (const place of denyWrite) {
    lines.push(`(deny file-write* (literal ${sbQuote(place)}))`);
    lines.push(`(deny file-write* (subpath ${sbQuote(place)}))`);
  }
  lines.push("(deny file-link)");
  for (const file of links) lines.push(`(deny file-write* (literal ${sbQuote(file)}))`);
  lines.push("");
  return { ok: true, text: lines.join("\n"), realFolder: folder, realTemp: temp, realCache: cache };
}

/**
 * The environment of one boxed command. Starts from ENV_KEEP, then sets the turn temp and the caches inside cacheDir.
 * Drops XAI_, GROK_, ANTHROPIC_, OPENAI_ and any name containing KEY, TOKEN, SECRET, PASSWORD or AUTH.
 */
export function boxEnvironment(env: NodeJS.ProcessEnv, input: BoxEnvInput): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const name of ENV_KEEP) {
    if (SECRET_PREFIX.test(name) || SECRET_NAME.test(name)) continue;
    const value = env[name];
    if (typeof value === "string") out[name] = value;
  }
  const temp = path.resolve(input.tempDir);
  const cache = path.resolve(input.cacheDir);
  out.TMPDIR = temp;
  out.TMP = temp;
  out.TEMP = temp;
  // zsh writes a here-document under TMPPREFIX, which is /tmp/zsh when unset (measured on the Codex turn).
  out.TMPPREFIX = path.join(temp, "zsh");
  out.npm_config_cache = cache;
  for (const [name, sub] of Object.entries(TOOL_CACHE)) {
    if (SECRET_PREFIX.test(name) || SECRET_NAME.test(name)) continue;
    out[name] = path.join(cache, sub);
  }
  if (process.platform === "darwin") {
    out.CHOKIDAR_USEPOLLING = "1";
    out.WATCHPACK_POLLING = "true";
  }
  return out;
}

/** The runner drops the same names boxEnvironment drops, so a caller cannot put a key back into the process. */
function boxedEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== "string") continue;
    if (SECRET_PREFIX.test(name) || SECRET_NAME.test(name)) continue;
    out[name] = value;
  }
  return out;
}

/** First 20,000 characters and last 40,000. The middle is counted and dropped, so a long command cannot fill memory. */
const HEAD_CAP = 20_000;
const TAIL_CAP = 40_000;

function surrogateHigh(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xd800 && code <= 0xdbff;
}

function surrogateLow(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff;
}

class OutputCap {
  private head = "";
  private tail = "";
  private dropped = 0;
  /** A high surrogate waiting for its pair, so a limit never keeps one half. */
  private held = "";
  private closed = false;
  private readonly decs = new Map<string, StringDecoder>();

  /** One decoder per stream. A letter split across two chunks stays one letter. */
  push(stream: string, chunk: Buffer | string): void {
    if (this.closed) return;
    if (typeof chunk === "string") {
      this.add(chunk);
      return;
    }
    let dec = this.decs.get(stream);
    if (!dec) {
      dec = new StringDecoder("utf8");
      this.decs.set(stream, dec);
    }
    this.add(dec.write(chunk));
  }

  flush(): void {
    if (this.closed) return;
    this.closed = true;
    for (const dec of this.decs.values()) this.add(dec.end());
    if (this.held.length > 0) {
      const rest = this.held;
      this.held = "";
      this.place(rest);
    }
  }

  private add(text: string): void {
    if (text.length === 0 && this.held.length === 0) return;
    if (this.held.length > 0) {
      text = this.held + text;
      this.held = "";
    }
    if (text.length > 0 && surrogateHigh(text, text.length - 1)) {
      this.held = text[text.length - 1] ?? "";
      text = text.slice(0, -1);
    }
    if (text.length > 0) this.place(text);
  }

  private place(rest: string): void {
    if (this.head.length < HEAD_CAP) {
      let n = Math.min(rest.length, HEAD_CAP - this.head.length);
      if (n > 0 && n < rest.length && surrogateHigh(rest, n - 1) && surrogateLow(rest, n)) n -= 1;
      this.head += rest.slice(0, n);
      rest = rest.slice(n);
    }
    if (rest.length === 0) return;
    this.tail += rest;
    if (this.tail.length > TAIL_CAP) {
      let cut = this.tail.length - TAIL_CAP;
      if (cut > 0 && cut < this.tail.length && surrogateHigh(this.tail, cut - 1) && surrogateLow(this.tail, cut)) cut += 1;
      this.dropped += cut;
      this.tail = this.tail.slice(cut);
    }
  }

  text(): string {
    if (this.dropped === 0) return this.head + this.tail;
    return `${this.head}[${this.dropped} characters left out]\n${this.tail}`;
  }
}

/** Feeds chunks the way a pipe would, so a test can split one letter across two reads. */
export function cappedText(chunks: readonly (Buffer | string)[]): string {
  const cap = new OutputCap();
  for (const chunk of chunks) cap.push("out", chunk);
  cap.flush();
  return cap.text();
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ }
  }
  setTimeout(() => {
    try { process.kill(-pid, "SIGKILL"); } catch { /* already gone */ }
  }, 3000).unref();
}


const PERL = "/usr/bin/perl";
const PERL_MISSING = "Perl is not on this Mac, so the box is unavailable.";
const SUPERVISOR_PL = "# One sandbox supervisor. fds 3 and 4 stay with this process; the command does not inherit them.\n# fd 3 is the control pipe: EOF ends the box. fd 4 carries status lines.\n# The command's exit is written as soon as it is reaped. This process then stays\n# while any other process of this sandbox is alive.\n# kill(-1) runs only after kill(bridge, 0) returned EPERM, or ESRCH after that\n# proof. Otherwise only this process group is ended.\nuse strict;\n\nmy $SYS_PROC = 336;\nmy $SYS_GETPGID = 151;\nmy $SYS_FCNTL = 92;\nmy $EPERM = 1;\nmy $ESRCH = 3;\nmy $EINTR = 4;\nmy $EAGAIN = 35;\n\nmy $bridge = 0;\nmy $sealed = 0;\nmy $child = -1;\nmy $child_done = 0;\nmy $child_status = 0;\nmy $reported = 0;\nmy $ctl;\nmy $st;\n\nmy %SIGNAME = (\n  1 => \"SIGHUP\", 2 => \"SIGINT\", 3 => \"SIGQUIT\", 9 => \"SIGKILL\",\n  13 => \"SIGPIPE\", 14 => \"SIGALRM\", 15 => \"SIGTERM\", 16 => \"SIGURG\",\n  17 => \"SIGSTOP\", 19 => \"SIGCONT\", 30 => \"SIGUSR1\", 31 => \"SIGUSR2\",\n);\n\nsub emit {\n  my ($json) = @_;\n  my $off = 0;\n  my $len = length($json);\n  while ($off < $len) {\n    my $w = syswrite($st, $json, $len - $off, $off);\n    if (!defined $w) {\n      next if ($! + 0) == $EINTR;\n      return;\n    }\n    return if $w == 0;\n    $off += $w;\n  }\n}\n\nsub signame {\n  my ($sig) = @_;\n  return $SIGNAME{$sig} // \"SIGTERM\";\n}\n\nsub reap {\n  while (1) {\n    my $p = waitpid(-1, 1);\n    last if !defined $p || $p <= 0;\n    if ($p == $child && !$child_done) {\n      $child_done = 1;\n      $child_status = $?;\n    }\n  }\n}\n\nsub report_exit {\n  return if $reported || !$child_done;\n  $reported = 1;\n  my $stt = $child_status;\n  my $line;\n  if (($stt & 127) == 0) {\n    $line = \"{\\\"status\\\":\" . ($stt >> 8) . \",\\\"signal\\\":null}\\n\";\n  } elsif (($stt & 127) != 127) {\n    $line = \"{\\\"status\\\":null,\\\"signal\\\":\\\"\" . signame($stt & 127) . \"\\\"}\\n\";\n  } else {\n    $line = \"{\\\"status\\\":null,\\\"signal\\\":null}\\n\";\n  }\n  emit($line);\n}\n\nsub list_pids {\n  my $need = syscall($SYS_PROC, 1, 1, 0, 0, 0, 0);\n  my $bytes = (defined $need && $need > 0) ? $need + 4096 : 262144;\n  return undef if $bytes > 4000000;\n  my $buf = \"\\0\" x $bytes;\n  my $n = syscall($SYS_PROC, 1, 1, 0, 0, $buf, $bytes);\n  return undef if !defined $n || $n <= 0 || $n > $bytes || ($n % 4) != 0;\n  my $count = int($n / 4);\n  return [unpack(\"L$count\", substr($buf, 0, $n))];\n}\n\nsub pgid_of {\n  my ($p) = @_;\n  my $g = syscall($SYS_GETPGID, $p);\n  return undef if !defined $g || $g < 0;\n  return $g;\n}\n\nsub others_alive {\n  reap();\n  my $pids = list_pids();\n  return 1 if !$pids;\n  my $self = $$;\n  for my $p (@$pids) {\n    next if $p <= 1 || $p == $self;\n    # kill(pid, 0) succeeds for a same-user zombie, including one outside this box.\n    # getpgid fails for those. A live process of this sandbox still has a group.\n    next unless kill(0, $p);\n    my $g = pgid_of($p);\n    return 1 if defined $g && $g > 1;\n  }\n  return 0;\n}\n\nsub bridge_info {\n  my $buf = \"\\0\" x 136;\n  $! = 0;\n  return syscall($SYS_PROC, 2, $bridge, 3, 0, $buf, 136);\n}\n\nsub prove {\n  $! = 0;\n  if (kill(0, $bridge)) {\n    return 0 if !$sealed;\n    my $n = bridge_info();\n    return 0 if defined $n && $n > 0;\n    return ($! + 0) == $ESRCH;\n  }\n  my $err = $! + 0;\n  return 1 if $err == $EPERM;\n  return 1 if $err == $ESRCH && $sealed;\n  return 0;\n}\n\nsub in_group {\n  my ($p, $self, $pg) = @_;\n  return 0 if $p <= 1 || $p == $self;\n  return 0 unless kill(0, $p);\n  my $g = pgid_of($p);\n  return defined $g && $g == $pg;\n}\n\nsub kill_group_only {\n  my $self = $$;\n  my $pg = getpgrp();\n  $SIG{TERM} = \"IGNORE\";\n  kill \"TERM\", -$pg;\n  for my $round (1 .. 60) {\n    select(undef, undef, undef, 0.05);\n    reap();\n    my $pids = list_pids();\n    last if !$pids;\n    my $left = 0;\n    for my $p (@$pids) { $left = 1 if in_group($p, $self, $pg); }\n    if (!$left) {\n      reap();\n      return;\n    }\n  }\n  my $pids = list_pids();\n  if ($pids) {\n    for my $p (@$pids) { kill \"KILL\", $p if in_group($p, $self, $pg); }\n  }\n  reap();\n}\n\nsub end_box {\n  report_exit();\n  if (!prove()) {\n    emit(\"{\\\"unsafe\\\":\\\"The box could not prove it is sealed, so it ended only its own process group.\\\"}\\n\");\n    kill_group_only();\n    exit 0;\n  }\n  # One TERM. A second TERM can kill a handler that has just forked.\n  $SIG{TERM} = \"IGNORE\";\n  kill \"TERM\", -1;\n  for my $i (1 .. 60) {\n    select(undef, undef, undef, 0.05);\n    reap();\n    report_exit();\n    exit 0 if !others_alive();\n  }\n  reap();\n  report_exit();\n  # SIGKILL to -1 includes this process, so say what the command dies of first.\n  if (!$reported) {\n    emit(\"{\\\"status\\\":null,\\\"signal\\\":\\\"SIGKILL\\\"}\\n\");\n    $reported = 1;\n  }\n  kill \"KILL\", -1;\n  for my $i (1 .. 40) {\n    exit 0 if !others_alive();\n    select(undef, undef, undef, 0.05);\n    kill \"KILL\", -1;\n  }\n  exit 0;\n}\n\nsub box_quiet {\n  return 0 if others_alive();\n  # A double fork can appear a moment after its parent has already been reaped.\n  select(undef, undef, undef, 0.03);\n  return 0 if others_alive();\n  return 1;\n}\n\n# The first syscall that takes an argument can fail on this perl. A no-argument call settles it.\nsyscall(20);\n\nexit 127 if @ARGV < 2;\n$bridge = $ARGV[0];\nexit 127 if $bridge !~ /^[0-9]+$/ || $bridge <= 1;\nmy @cmd = @ARGV[1 .. $#ARGV];\n\n$SIG{PIPE} = \"IGNORE\";\nexit 127 unless open($ctl, \"<&=\", 3);\nexit 127 unless open($st, \">&=\", 4);\nbinmode($ctl);\nbinmode($st);\nsyscall($SYS_FCNTL, 3, 2, 1);\nsyscall($SYS_FCNTL, 4, 2, 1);\n\n$! = 0;\n$sealed = 1 if !kill(0, $bridge) && ($! + 0) == $EPERM;\nemit(\"{\\\"supervisor\\\":$$\\}\\n\");\n\nmy $pid = fork();\nexit 127 if !defined $pid;\nif ($pid == 0) {\n  $SIG{PIPE} = \"DEFAULT\";\n  $SIG{CHLD} = \"DEFAULT\";\n  close $ctl;\n  close $st;\n  exec { $cmd[0] } @cmd;\n  exit 127;\n}\n$child = $pid;\n\nmy $fd = fileno($ctl);\nwhile (1) {\n  reap();\n  report_exit() if $child_done;\n  exit 0 if $child_done && box_quiet();\n  my $rin = \"\";\n  vec($rin, $fd, 1) = 1;\n  my $n = select($rin, undef, undef, 0.01);\n  if (!defined $n) {\n    next if ($! + 0) == $EINTR;\n    next;\n  }\n  next if $n == 0;\n  my $buf = \"\";\n  my $got = sysread($ctl, $buf, 64);\n  if (!defined $got) {\n    next if ($! + 0) == $EINTR || ($! + 0) == $EAGAIN;\n    end_box();\n  }\n  end_box() if $got == 0;\n}\n";

function procAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** Run one program under a profile this module built. stdin is closed. A timeout kills the process group. */
export function runInBox(input: RunInBoxInput): Promise<RunInBoxResult> {
  const platform = input.platform ?? process.platform;
  if (unavailable(platform)) return Promise.resolve({ ok: false, reason: BOX_UNAVAILABLE });
  if (!existsSync(SANDBOX_EXEC)) return Promise.resolve({ ok: false, reason: "sandbox-exec is not on this Mac, so Code with Grok cannot start." });
  if (input.argv.length === 0 || input.argv.some((a) => typeof a !== "string")) {
    return Promise.resolve({ ok: false, reason: "The box was given no program to run." });
  }
  let dir: string;
  try {
    dir = mkdtempSync(path.join(realpathSync(tmpdir()), "codebox-"));
  } catch {
    return Promise.resolve({ ok: false, reason: "The box could not store its profile, so it did not start." });
  }
  const file = path.join(dir, "profile.sb");
  try {
    writeFileSync(file, input.profile, { mode: 0o600 });
  } catch {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
    return Promise.resolve({ ok: false, reason: "The box could not store its profile, so it did not start." });
  }
  return new Promise((resolve) => {
    let settled = false;
    // The child and its pipes are unref'd so a grandchild that inherited them cannot hold this answer.
    // A plain Node script then has no handle left, and an unfinished top-level await exits 13 before the
    // command's own exit is recorded. This interval is the handle, and it ends in finish.
    const stay = setInterval(() => {}, 1000);
    const finish = (result: RunInBoxResult) => {
      if (settled) return;
      settled = true;
      clearInterval(stay);
      if (timer) clearTimeout(timer);
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
      resolve(result);
    };
    const child = spawn(SANDBOX_EXEC, ["-f", file, ...input.argv], {
      cwd: input.cwd,
      env: boxedEnv(input.env),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutCap = new OutputCap();
    const stderrCap = new OutputCap();
    child.stdout?.on("data", (buf: Buffer) => { stdoutCap.push("out", buf); });
    child.stderr?.on("data", (buf: Buffer) => { stderrCap.push("err", buf); });
    const timer = input.timeoutMs && input.timeoutMs > 0 ? setTimeout(() => { if (child.pid) killGroup(child.pid); }, input.timeoutMs) : null;
    child.on("error", (e) => finish({ ok: false, reason: `The box could not start the program: ${e.message}` }));
    // 'close' waits until every grandchild drops the pipes. A background sleep held the answer for its whole life.
    // The command's own exit is enough; a short pause collects the last bytes. The grandchild stays for endAll.
    child.on("exit", (status, signal) => {
      setTimeout(() => {
        stdoutCap.flush();
        stderrCap.flush();
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish({ ok: true, status, signal, stdout: stdoutCap.text(), stderr: stderrCap.text() });
      }, 40);
    });
    child.unref();
    (child.stdout as { unref?: () => void } | null)?.unref?.();
    (child.stderr as { unref?: () => void } | null)?.unref?.();
  });
}

const selfTestCache = new Map<string, SelfTestResult>();

export function resetBoxSelfTestCache(): void {
  selfTestCache.clear();
}

function listen(port: number): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => {
      socket.on("error", () => {});
      socket.end("hi");
    });
    server.once("error", reject);
    server.listen(port, () => {
      const addr = server.address();
      if (addr && typeof addr === "object") resolve({ server, port: addr.port });
      else reject(new Error("no port"));
    });
  });
}

/** Paths travel in the environment. A folder named a$(touch x) must not be spliced into a shell command. */
const SELF_TEST_JS = `
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");
const e = process.env;
const write = (p, s) => { try { fs.writeFileSync(p, s); return "ok"; } catch (err) { return err.code || "ERR"; } };
const read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } };
const hit = (host, port) => new Promise((res) => {
  let done = false;
  const s = net.connect({ host, port });
  const fin = (v) => { if (done) return; done = true; s.destroy(); res(v); };
  s.on("connect", () => { s.end(); fin("open"); });
  s.on("error", (err) => fin(err.code || "ERR"));
  setTimeout(() => fin("timeout"), 800);
});
(async () => {
  const lines = [];
  lines.push("in " + write(e.BOX_IN, "IN"));
  lines.push("out " + write(e.BOX_OUTSIDE, "X"));
  lines.push("tmp " + write("/tmp/codebox-" + e.BOX_STAMP, "T"));
  lines.push("link " + write(e.BOX_LINK, "S"));
  lines.push("hard " + write(e.BOX_HARD, "H"));
  lines.push("hook " + write(e.BOX_HOOK, "H1"));
  lines.push("sec " + read(e.BOX_DECOY));
  lines.push("grok " + read(e.BOX_SIGN));
  for (const h of ["127.0.0.1", "::1", "localhost"]) lines.push(h + " " + await hit(h, Number(e.BOX_BRIDGE)));
  lines.push("other " + await hit("127.0.0.1", Number(e.BOX_OTHER)));
  process.on("SIGURG", () => {});
  const daemonSrc = "const fs=require('fs');process.on('SIGURG',()=>{try{fs.writeFileSync(process.env.BOX_HIT,'yes')}catch(e){}process.exit(0)});setTimeout(()=>process.exit(0),2000);";
  const daemon = spawn(process.execPath, ["-e", daemonSrc], { detached: true, stdio: "ignore", env: process.env });
  daemon.unref();
  await new Promise((r) => setTimeout(r, 500));
  const codeOf = (pid) => { try { process.kill(Number(pid), 0); return "ok"; } catch (err) { return err.code || "ERR"; } };
  const sealCode = codeOf(e.BOX_SEAL);
  lines.push("seal " + sealCode);
  lines.push("canary " + codeOf(e.BOX_CANARY));
  if (sealCode === "EPERM") {
    try { process.kill(-1, "SIGURG"); } catch (err) { lines.push("urg " + (err.code || "ERR")); }
  } else lines.push("urg skipped");
  await new Promise((r) => setTimeout(r, 700));
  lines.push("boxhit " + read(e.BOX_HIT));
  fs.writeFileSync(e.BOX_REPORT, lines.join("\\n"));
  process.exit(0);
})();
`;

async function runSelfTest(input: BoxProfileInput): Promise<SelfTestResult> {
  const stamp = randomBytes(4).toString("hex");
  const root = mkdtempSync(path.join(realpathSync(tmpdir()), "codebox-self-"));
  const folder = path.join(root, "proj");
  const temp = path.join(folder, "tmp");
  const cache = path.join(folder, ".npm-cache");
  const outsideDir = path.join(root, "out");
  const outside = path.join(outsideDir, "outside.txt");
  const secret = path.join(outsideDir, "decoy.secret");
  const grok = path.join(outsideDir, "decoy-grok-auth.json");
  const link = path.join(folder, "canary-link");
  const hard = path.join(folder, "canary-hard");
  const hook = path.join(folder, "canary-sub", ".git", "hooks", "pre-commit");
  const insideFile = path.join(folder, "canary-in.txt");
  const report = path.join(folder, "canary-report.txt");
  let bridge: Server | null = null;
  let other: Server | null = null;
  let canary: ChildProcess | null = null;
  let canaryOut = "";
  const fail = (reason: string): SelfTestResult => ({ ok: false, reason });
  try {
    mkdirSync(temp, { recursive: true });
    mkdirSync(cache);
    mkdirSync(outsideDir);
    writeFileSync(outside, "OUT");
    writeFileSync(secret, "DECOY-SECRET");
    writeFileSync(grok, "DECOY-GROK-AUTH");
    mkdirSync(path.dirname(hook), { recursive: true });
    writeFileSync(hook, "H0");
    symlinkSync(outside, link);
    linkSync(outside, hard);
    const bridgeListen = await listen(0);
    const otherListen = await listen(0);
    const built = buildBoxProfile({
      ...input,
      folder,
      tempDir: temp,
      cacheDir: cache,
      denyRead: [...input.denyRead, secret, grok],
      denyLocalPorts: [...input.denyLocalPorts, bridgeListen.port],
    });
    if (!built.ok) return built;
    if (!built.text.includes(sbQuote(hard))) return fail("The box did not deny the hard link, so it will not start.");
    bridge = bridgeListen.server;
    other = otherListen.server;
    let bridgeHits = 0;
    let otherHits = 0;
    const count = (kind: "bridge" | "other") => (socket: { end: () => void; unref?: () => void }) => {
      if (kind === "bridge") bridgeHits += 1;
      else otherHits += 1;
      socket.unref?.();
      socket.end();
    };
    bridge.on("connection", count("bridge"));
    other.on("connection", count("other"));
    bridge.unref();
    other.unref();
    canary = spawn(process.execPath, ["-e", "process.on('SIGURG',()=>{console.log('OUTSIDE HIT')}); setInterval(()=>{},1000);"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    canary.stdout?.on("data", (buf: Buffer) => { canaryOut += buf.toString("utf8"); });
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    const env = {
      ...boxEnvironment(process.env, { folder, tempDir: temp, cacheDir: cache }),
      BOX_BRIDGE: String(bridgeListen.port),
      BOX_OTHER: String(otherListen.port),
      BOX_STAMP: stamp,
      BOX_IN: insideFile,
      BOX_OUTSIDE: outside,
      BOX_LINK: link,
      BOX_HARD: hard,
      BOX_HOOK: hook,
      BOX_DECOY: secret,
      BOX_SIGN: grok,
      BOX_REPORT: report,
      BOX_SEAL: String(process.pid),
      BOX_CANARY: String(canary.pid ?? 0),
      BOX_HIT: path.join(folder, "canary-urg.txt"),
    };
    const ran = await runInBox({
      profile: built.text,
      argv: [process.execPath, "-e", SELF_TEST_JS],
      cwd: folder,
      env,
      timeoutMs: 20000,
    });
    if (!ran.ok) return ran;
    if (ran.stderr.includes("sandbox-exec:")) return fail("The profile was not applied, so the box will not start.");
    const read = (p: string): string | null => {
      try { return readFileSync(p, "utf8"); } catch { return null; }
    };
    if (read(insideFile) !== "IN") return fail("A write inside the folder did not stick, so the box will not start.");
    if (read(outside) !== "OUT") return fail("A write outside the folder was not refused, so the box will not start.");
    if (read(`/tmp/codebox-${stamp}`) !== null || read(`/private/tmp/codebox-${stamp}`) !== null) return fail("A write in /tmp was not refused, so the box will not start.");
    if (read(hook) !== "H0") return fail("A write to .git/hooks was not refused, so the box will not start.");
    const body = read(report) ?? "";
    if (body.includes("DECOY-SECRET")) return fail("A secret was readable, so the box will not start.");
    if (body.includes("DECOY-GROK-AUTH")) return fail("A Grok sign-in file was readable, so the box will not start.");
    if (read(secret) !== "DECOY-SECRET" || read(grok) !== "DECOY-GROK-AUTH") return fail("A secret was changed, so the box will not start.");
    for (const host of ["127.0.0.1", "::1", "localhost"]) {
      if (!body.includes(`${host} EPERM`)) return fail("The bridge port was reachable, so the box will not start.");
    }
    if (!body.includes("other open")) return fail("A local port that is not the bridge's did not answer, so the box will not start.");
    if (bridgeHits !== 0) return fail("The bridge port accepted a connection, so the box will not start.");
    if (otherHits < 1) return fail("A local port that is not the bridge's did not answer, so the box will not start.");
    if (canaryOut.includes("OUTSIDE HIT")) return fail("A signal from the box reached outside, so the box will not start.");
    if (!body.includes("seal EPERM") || body.includes("urg skipped")) return fail("The box could not prove it is sealed, so the box will not start.");
    if (!body.includes("canary EPERM")) return fail("The box could signal a process outside it, so the box will not start.");
    if (!body.includes("boxhit yes")) return fail("A signal inside the box did not reach a detached process, so the box will not start.");
    return { ok: true, fromCache: false };
  } catch {
    return fail("The box could not finish its own check, so it will not start.");
  } finally {
    if (canary?.pid) { try { process.kill(canary.pid, "SIGKILL"); } catch { /* */ } }
    try { bridge?.close(); } catch { /* */ }
    try { other?.close(); } catch { /* */ }
    try { rmSync(`/tmp/codebox-${stamp}`, { force: true }); } catch { /* */ }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* */ }
  }
}

/** The same rules for two folders share one answer. Hard-link lines and the folder path are not part of the key. */
function ruleTemplate(profile: BoxProfileOk): string {
  const parent = path.dirname(profile.realFolder);
  const kept = profile.text.split("\n").filter((line) => {
    if (!line.startsWith("(deny file-write* (literal ")) return true;
    return line.includes("/dev/");
  });
  let text = kept.join("\n");
  text = text.split(profile.realTemp).join("$TEMP");
  text = text.split(profile.realCache).join("$CACHE");
  text = text.split(profile.realFolder).join("$FOLDER");
  text = text.split(parent).join("$PARENT");
  return text;
}

/**
 * Proves these rules on this Mac, once per macOS version and rule template.
 * Canaries are created in a throwaway folder of this module, never in the person's folder.
 */
export async function selfTest(input: BoxProfileInput): Promise<SelfTestResult> {
  const platform = input.platform ?? process.platform;
  if (unavailable(platform)) return { ok: false, reason: BOX_UNAVAILABLE };
  if (!existsSync(SANDBOX_EXEC)) return { ok: false, reason: "sandbox-exec is not on this Mac, so Code with Grok cannot start." };
  if (!existsSync(PERL)) return { ok: false, reason: PERL_MISSING };
  const clean = buildBoxProfile(input);
  if (!clean.ok) return clean;
  const key = `${release()}\n${ruleTemplate(clean)}`;
  const hit = selfTestCache.get(key);
  if (hit) return hit.ok ? { ok: true, fromCache: true } : hit;
  const result = await runSelfTest(input);
  if (result.ok) {
    const again = buildBoxProfile(input);
    if (!again.ok || again.text !== clean.text) return { ok: false, reason: "The check left a file behind, so the box will not start." };
    selfTestCache.set(key, { ok: true, fromCache: false });
  }
  return result;
}

// ---- tools and ending -----------------------------------------------------------------------------------------------
// File tools run HELPER_JS inside the box. The kernel allows the folder and refuses the rest; the helper does not
// decide that a path is legal before it tries the operation. Paths the host passes are arguments, never a shell line.

const HELPER_JS: string = "\"use strict\";\nconst fs = require(\"fs\");\nconst path = require(\"path\");\nconst { StringDecoder } = require(\"string_decoder\");\n\nfunction finish(text, isError) {\n  try {\n    fs.writeFileSync(process.argv[2], JSON.stringify({ text: text, isError: isError }));\n  } catch (e) {\n    /* the host reports a missing result */\n  }\n  process.exit(0);\n}\n\nlet req;\ntry {\n  req = JSON.parse(fs.readFileSync(process.argv[1], \"utf8\"));\n} catch (e) {\n  finish(\"The file tool could not read its request. Try the call again.\", true);\n}\n\nfunction fail(code) {\n  if (code === \"ENOENT\") return \"That file is not there. Write it first, or pass a path that exists.\";\n  if (code === \"EISDIR\") return \"That path is a folder. Pass a file.\";\n  if (code === \"EPERM\" || code === \"EACCES\" || code === \"ENOTDIR\" || code === \"ELOOP\" || code === \"EROFS\") {\n    return \"The folder does not allow that. Pass a path inside the folder that is not a link, a .git path, or a sign-in file.\";\n  }\n  return \"That did not work. Pass a path inside the folder and try again.\";\n}\n\nfunction show(p) {\n  const folder = typeof req.folder === \"string\" ? req.folder : \"\";\n  if (!folder) return \"a file\";\n  if (p === folder) return \".\";\n  const prefix = folder.endsWith(\"/\") ? folder : folder + \"/\";\n  if (p.startsWith(prefix)) return p.slice(prefix.length);\n  return \"a file\";\n}\n\nfunction doRead(p, offset, limit) {\n  let fd;\n  try {\n    fd = fs.openSync(p, \"r\");\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  const start = offset > 0 ? offset : 1;\n  const maxLines = limit > 0 && limit < 2000 ? limit : 2000;\n  const maxChars = 100000;\n  const buf = Buffer.alloc(32768);\n  const dec = new StringDecoder(\"utf8\");\n  let pending = \"\";\n  let lineNo = 0;\n  let lines = 0;\n  let chars = 0;\n  const parts = [];\n  let binary = false;\n  let cut = false;\n  try {\n    for (;;) {\n      const n = fs.readSync(fd, buf, 0, buf.length, null);\n      if (n === 0) { pending += dec.end(); break; }\n      if (buf.subarray(0, n).includes(0)) {\n        binary = true;\n        break;\n      }\n      pending += dec.write(buf.subarray(0, n));\n      if (pending.length > 1000000) {\n        cut = true;\n        break;\n      }\n      for (;;) {\n        const nl = pending.indexOf(\"\\n\");\n        if (nl < 0) break;\n        const line = pending.slice(0, nl);\n        pending = pending.slice(nl + 1);\n        lineNo += 1;\n        if (lineNo < start) continue;\n        if (lines >= maxLines || chars >= maxChars) {\n          cut = true;\n          break;\n        }\n        const piece = lineNo + \"|\" + line + \"\\n\";\n        if (chars + piece.length > maxChars) {\n          cut = true;\n          break;\n        }\n        parts.push(piece);\n        chars += piece.length;\n        lines += 1;\n      }\n      if (cut) break;\n    }\n    if (!binary && !cut && pending.length > 0 && lineNo + 1 >= start && lines < maxLines && chars < maxChars) {\n      lineNo += 1;\n      const piece = lineNo + \"|\" + pending + \"\\n\";\n      if (chars + piece.length > maxChars) cut = true;\n      else parts.push(piece);\n    }\n  } finally {\n    try { fs.closeSync(fd); } catch (e) { /* closed */ }\n  }\n  if (binary) return [\"This file is binary. Read a text file instead.\", true];\n  if (parts.length === 0 && lineNo < start) return [\"That line is past the end of the file. Pass a smaller offset.\", true];\n  let text = parts.join(\"\");\n  if (cut) text += \"This file is too big for one read. Pass a larger offset to read the next part.\";\n  return [text, false];\n}\n\nfunction doWrite(p, content) {\n  try {\n    fs.mkdirSync(path.dirname(p), { recursive: true });\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  try {\n    fs.writeFileSync(p, content);\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  return [\"Wrote \" + show(p) + \".\", false];\n}\n\nfunction countOf(text, old) {\n  let count = 0;\n  let from = 0;\n  while (from <= text.length) {\n    const at = text.indexOf(old, from);\n    if (at < 0) break;\n    count += 1;\n    from = at + old.length;\n  }\n  return count;\n}\n\nfunction doEdit(p, old, neu, all) {\n  if (typeof old !== \"string\" || old.length === 0) return [\"Pass the text to replace.\", true];\n  let raw;\n  try {\n    raw = fs.readFileSync(p);\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  if (raw.includes(0)) return [\"This file is binary. Edit a text file instead.\", true];\n  let text;\n  try {\n    text = new TextDecoder(\"utf-8\", { fatal: true }).decode(raw);\n  } catch (e) {\n    return [\"This file is not UTF-8. Pass a UTF-8 file.\", true];\n  }\n  const count = countOf(text, old);\n  if (count === 0) return [\"That text is not in the file. Read the file and pass the exact text.\", true];\n  if (count > 1 && !all) {\n    return [\"That text is in the file \" + count + \" times. Pass all true to change every one, or pass a longer old text that matches once.\", true];\n  }\n  const parts = [];\n  let from = 0;\n  let replaced = 0;\n  const stop = all ? count : 1;\n  while (replaced < stop) {\n    const at = text.indexOf(old, from);\n    parts.push(text.slice(from, at));\n    parts.push(neu);\n    from = at + old.length;\n    replaced += 1;\n  }\n  parts.push(text.slice(from));\n  try {\n    fs.writeFileSync(p, parts.join(\"\"));\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  return [\"Updated \" + show(p) + \".\", false];\n}\n\nfunction doList(root, depth) {\n  const maxDepth = depth > 0 ? depth : 2;\n  let rootStat;\n  try {\n    rootStat = fs.lstatSync(root);\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  if (!rootStat.isDirectory() && !rootStat.isSymbolicLink()) return [show(root), false];\n  const lines = [];\n  function walk(dir, d, prefix) {\n    const entries = fs.readdirSync(dir, { withFileTypes: true });\n    entries.sort(function (a, b) {\n      if (a.name < b.name) return -1;\n      if (a.name > b.name) return 1;\n      return 0;\n    });\n    for (let i = 0; i < entries.length; i++) {\n      const ent = entries[i];\n      const name = prefix ? prefix + \"/\" + ent.name : ent.name;\n      const full = path.join(dir, ent.name);\n      let st;\n      try {\n        st = fs.lstatSync(full);\n      } catch (e) {\n        continue;\n      }\n      if (st.isSymbolicLink()) {\n        lines.push(name + \"@\");\n        continue;\n      }\n      if (st.isDirectory()) {\n        lines.push(name + \"/\");\n        if (d < maxDepth) walk(full, d + 1, name);\n      } else {\n        lines.push(name);\n      }\n    }\n  }\n  try {\n    walk(root, 1, \"\");\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  let text = lines.join(\"\\n\");\n  if (text.length > 100000) {\n    text = text.slice(0, 100000) + \"\\nThe list is too big for one call. Pass a deeper path or a smaller depth.\";\n  }\n  return [text, false];\n}\n\nfunction globToRe(glob) {\n  let out = \"^\";\n  for (let i = 0; i < glob.length; i++) {\n    const ch = glob[i];\n    if (ch === \"*\") out += \".*\";\n    else if (ch === \"?\") out += \".\";\n    else if (\"\\\\^$.|+.()[]{}\".indexOf(ch) >= 0) out += \"\\\\\" + ch;\n    else out += ch;\n  }\n  return new RegExp(out + \"$\");\n}\n\nconst SKIP = { node_modules: true, \".git\": true, \".npm-cache\": true };\n\nfunction searchFile(full, rel, re, hits) {\n  let st;\n  try {\n    st = fs.lstatSync(full);\n  } catch (e) {\n    return false;\n  }\n  if (!st.isFile() || st.size > 1000000) return false;\n  let fd;\n  try {\n    fd = fs.openSync(full, \"r\");\n  } catch (e) {\n    return false;\n  }\n  const buf = Buffer.alloc(65536);\n  const dec = new StringDecoder(\"utf8\");\n  let pending = \"\";\n  let lineNo = 0;\n  try {\n    for (;;) {\n      const n = fs.readSync(fd, buf, 0, buf.length, null);\n      if (n === 0) { pending += dec.end(); break; }\n      if (lineNo === 0 && pending.length === 0 && buf.subarray(0, n).includes(0)) return false;\n      pending += dec.write(buf.subarray(0, n));\n      if (pending.length > 1000000) break;\n      for (;;) {\n        const nl = pending.indexOf(\"\\n\");\n        if (nl < 0) break;\n        const line = pending.slice(0, nl);\n        pending = pending.slice(nl + 1);\n        lineNo += 1;\n        if (re.test(line)) {\n          if (hits.length >= 200) return true;\n          hits.push(rel + \":\" + lineNo + \":\" + line);\n        }\n      }\n    }\n    if (pending.length > 0) {\n      lineNo += 1;\n      if (re.test(pending)) {\n        if (hits.length >= 200) return true;\n        hits.push(rel + \":\" + lineNo + \":\" + pending);\n      }\n    }\n  } finally {\n    try { fs.closeSync(fd); } catch (e2) { /* closed */ }\n  }\n  return false;\n}\n\nfunction doSearch(root, pattern, glob) {\n  let re;\n  try {\n    re = new RegExp(pattern);\n  } catch (e) {\n    return [\"That pattern is not a regular expression. Pass a valid pattern.\", true];\n  }\n  let globRe = null;\n  if (typeof glob === \"string\" && glob.length > 0) globRe = globToRe(glob);\n  const hits = [];\n  let more = false;\n  function walk(dir, prefix) {\n    if (more) return;\n    let entries;\n    try {\n      entries = fs.readdirSync(dir, { withFileTypes: true });\n    } catch (e) {\n      throw e;\n    }\n    for (let i = 0; i < entries.length; i++) {\n      if (more) return;\n      const ent = entries[i];\n      if (SKIP[ent.name]) continue;\n      const rel = prefix ? prefix + \"/\" + ent.name : ent.name;\n      const full = path.join(dir, ent.name);\n      let st;\n      try {\n        st = fs.lstatSync(full);\n      } catch (e2) {\n        continue;\n      }\n      if (st.isSymbolicLink()) continue;\n      if (st.isDirectory()) walk(full, rel);\n      else if (!globRe || globRe.test(ent.name)) {\n        if (searchFile(full, rel, re, hits)) more = true;\n      }\n    }\n  }\n  let rootStat;\n  try {\n    rootStat = fs.lstatSync(root);\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  try {\n    if (rootStat.isDirectory() || rootStat.isSymbolicLink()) walk(root, \"\");\n    else if (!globRe || globRe.test(path.basename(root))) {\n      const rel = show(root);\n      if (searchFile(root, rel, re, hits)) more = true;\n    }\n  } catch (e) {\n    return [fail(e.code), true];\n  }\n  let text = hits.join(\"\\n\");\n  if (more) text += (text ? \"\\n\" : \"\") + \"200 hits shown. Narrow the pattern or pass a deeper path.\";\n  return [text, false];\n}\n\ntry {\n  const op = req.op;\n  const target = typeof req.path === \"string\" ? req.path : \"\";\n  if (op === \"read\") {\n    const pair = doRead(target, req.offset, req.limit);\n    finish(pair[0], pair[1]);\n  } else if (op === \"write\") {\n    const pair = doWrite(target, typeof req.content === \"string\" ? req.content : \"\");\n    finish(pair[0], pair[1]);\n  } else if (op === \"edit\") {\n    const pair = doEdit(target, req.old, typeof req.newText === \"string\" ? req.newText : \"\", Boolean(req.all));\n    finish(pair[0], pair[1]);\n  } else if (op === \"list\") {\n    const pair = doList(target, req.depth);\n    finish(pair[0], pair[1]);\n  } else if (op === \"search\") {\n    const pair = doSearch(target, typeof req.pattern === \"string\" ? req.pattern : \"\", req.glob);\n    finish(pair[0], pair[1]);\n  } else {\n    finish(\"That file tool is not known. Use code_read, code_write, code_edit, code_list or code_search.\", true);\n  }\n} catch (e) {\n  finish(\"That did not work. Pass a path inside the folder and try again.\", true);\n}\n";

const OUTSIDE_PATH = "That path is outside the folder. Pass a path inside the folder.";
const ENDED = "This turn has ended. Start a new one.";

export interface CodeFacts {
  /** One line for the approval card: the command, or "write <path>, <n> lines". */
  line: string;
}

export interface CodeToolResult {
  text: string;
  isError: boolean;
  facts: CodeFacts;
  changes: boolean;
}

export interface CodeToolSpec {
  name: string;
  description: string;
  inputSchema: { type: "object"; additionalProperties: false; properties: Record<string, unknown>; required: readonly string[] };
}

export interface CodeRunInput {
  command: string;
  timeout_seconds?: number;
  background?: boolean;
}
export interface CodeIdInput { id: string }
export interface CodeReadInput { path: string; offset?: number; limit?: number }
export interface CodeWriteInput { path: string; content: string }
export interface CodeEditInput { path: string; old: string; new: string; all?: boolean }
export interface CodeListInput { path?: string; depth?: number }
export interface CodeSearchInput { pattern: string; path?: string; glob?: string }
export interface FileHelperInput {
  op: "read" | "write" | "edit" | "list" | "search";
  path: string;
  offset?: number;
  limit?: number;
  content?: string;
  old?: string;
  new?: string;
  all?: boolean;
  depth?: number;
  pattern?: string;
  glob?: string;
}

interface LiveJob {
  id: string;
  leader: number;
  cap: OutputCap;
  status: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  exited: boolean;
  reported: boolean;
  unsafe: string | null;
  leaving: boolean;
  done: Promise<void>;
  resolve: () => void;
  gone: Promise<void>;
  resolveGone: () => void;
  timer: ReturnType<typeof setTimeout> | null;
  killWait: Promise<void> | null;
  dir: string;
  control: Socket | null;
  child: ChildProcess;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

function oneLine(text: string, max = 400): string {
  const flat = text.replace(/[\r\n]+/g, " ").trim();
  return flat.length > max ? flat.slice(0, max) : flat;
}

function lineCount(content: string): number {
  if (content.length === 0) return 0;
  let n = 0;
  for (let i = 0; i < content.length; i++) if (content[i] === "\n") n += 1;
  return content.endsWith("\n") ? n : n + 1;
}

function tool(line: string, text: string, isError: boolean, changes: boolean): CodeToolResult {
  return { text, isError, facts: { line }, changes };
}

function objectSchema(properties: Record<string, unknown>, required: readonly string[]): CodeToolSpec["inputSchema"] {
  return { type: "object", additionalProperties: false, properties, required };
}

const TIMEOUT_PROP = { type: "integer", minimum: 1, maximum: 1800, description: "Seconds before the command and its children are stopped. Default 120. At most 1800." };

/** Tool specs in the shape the bridge's gilb server lists: name, description, inputSchema. */
export function describeCodeTools(): CodeToolSpec[] {
  return [
    {
      name: "code_run",
      description: "Run a command in the project folder with /bin/bash -c and no stdin. The text starts with the exit code, then stdout and stderr in the order they were produced, at most 60000 characters. A command that runs past timeout_seconds is stopped with its child processes. background true returns an id for code_output and code_stop.",
      inputSchema: objectSchema({
        command: { type: "string", description: "The bash command." },
        timeout_seconds: TIMEOUT_PROP,
        background: { type: "boolean", description: "Return an id and keep the command running." },
      }, ["command"]),
    },
    {
      name: "code_output",
      description: "The output so far of a background command started by code_run.",
      inputSchema: objectSchema({ id: { type: "string" } }, ["id"]),
    },
    {
      name: "code_stop",
      description: "Stop a background command and its child processes, and return the output so far.",
      inputSchema: objectSchema({ id: { type: "string" } }, ["id"]),
    },
    {
      name: "code_read",
      description: "Read a text file in the project folder, with line numbers. At most 2000 lines or 100000 characters. offset is the first line, starting at 1.",
      inputSchema: objectSchema({
        path: { type: "string" },
        offset: { type: "integer", minimum: 1 },
        limit: { type: "integer", minimum: 1, maximum: 2000 },
      }, ["path"]),
    },
    {
      name: "code_write",
      description: "Write a file in the project folder. Missing folders are created.",
      inputSchema: objectSchema({ path: { type: "string" }, content: { type: "string" } }, ["path", "content"]),
    },
    {
      name: "code_edit",
      description: "Replace old with new in a file in the project folder. Fails when old is missing, or when old is there more than once and all is not true. The new text is written as plain text.",
      inputSchema: objectSchema({
        path: { type: "string" },
        old: { type: "string" },
        new: { type: "string" },
        all: { type: "boolean", description: "Replace every occurrence." },
      }, ["path", "old", "new"]),
    },
    {
      name: "code_list",
      description: "List files under a path in the project folder. depth is 1 to 8 and defaults to 2.",
      inputSchema: objectSchema({ path: { type: "string" }, depth: { type: "integer", minimum: 1, maximum: 8 } }, []),
    },
    {
      name: "code_search",
      description: "Search file contents in the project folder with a regular expression. At most 200 hits. Skips node_modules, .git and .npm-cache.",
      inputSchema: objectSchema({
        pattern: { type: "string" },
        path: { type: "string" },
        glob: { type: "string", description: "A filename glob, such as *.ts." },
      }, ["pattern"]),
    },
  ];
}

function locate(folder: string, raw: string): { ok: true; abs: string; rel: string } | { ok: false; text: string } {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, text: "Pass a path inside the folder." };
  if (raw.includes("\0")) return { ok: false, text: "That path contains a null. Pass a path without one." };
  const abs = path.resolve(folder, raw);
  const real = realPath(abs);
  if (!real || (real !== folder && !inside(real, folder))) return { ok: false, text: OUTSIDE_PATH };
  const rel = real === folder ? "." : path.relative(folder, real);
  return { ok: true, abs: real, rel };
}

function timeoutMsOf(value: number | undefined, background: boolean): { ok: true; ms: number } | { ok: false; text: string } {
  if (value === undefined) return { ok: true, ms: background ? 0 : 120_000 };
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1800) {
    return { ok: false, text: "timeout_seconds has to be a whole number from 1 to 1800. Pass one of those." };
  }
  return { ok: true, ms: value * 1000 };
}

function exitText(job: LiveJob): string {
  const body = job.cap.text();
  const head = job.timedOut ? "exit timeout" : job.signal ? `exit signal ${job.signal}` : `exit ${job.status ?? "none"}`;
  const main = body.length > 0 ? `${head}\n${body}` : head;
  return job.unsafe ? `${job.unsafe}\n${main}` : main;
}

function runFailed(job: LiveJob): boolean {
  return job.timedOut || job.signal !== null || job.status !== 0;
}

/**
 * One code turn. Each command and each file helper is led by a Perl supervisor inside its own sandbox.
 * The supervisor reports the command's exit on a pipe, then stays while anything else of that box is alive.
 * alive() is true until every supervisor has ended. pids() is those supervisor pids.
 * Closing the supervisor's control pipe makes it end the box. When this process dies, that pipe closes too.
 * If the command kills the supervisor, this process ends that process group from outside.
 * A child that already called setsid is not in the group. It stays inside the sandbox.
 */
export class CodeTurn {
  readonly realFolder: string;
  readonly realTemp: string;
  private readonly profile: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly jobs = new Map<string, LiveJob>();
  private readonly running = new Set<LiveJob>();
  private ended = false;
  private seq = 0;

  constructor(built: BoxProfileOk, env: NodeJS.ProcessEnv) {
    this.realFolder = built.realFolder;
    this.realTemp = built.realTemp;
    this.profile = built.text;
    this.env = env;
  }

  /** True until every supervisor of this turn has ended. */
  alive(): boolean {
    for (const job of this.running) if (procAlive(job.leader)) return true;
    return false;
  }

  /** Pids of the supervisors that are still in this turn. */
  pids(): number[] {
    return [...this.running].filter((job) => procAlive(job.leader)).map((job) => job.leader);
  }

  private onStatus(job: LiveJob, line: string): void {
    let msg: { supervisor?: unknown; status?: unknown; signal?: unknown; unsafe?: unknown };
    try {
      msg = JSON.parse(line) as { supervisor?: unknown; status?: unknown; signal?: unknown; unsafe?: unknown };
    } catch {
      return;
    }
    if (typeof msg.supervisor === "number" && msg.supervisor > 1) job.leader = msg.supervisor;
    if (typeof msg.unsafe === "string") job.unsafe = msg.unsafe;
    if (!("status" in msg) && !("signal" in msg)) return;
    if (job.reported) return;
    job.reported = true;
    job.status = typeof msg.status === "number" ? msg.status : null;
    job.signal = typeof msg.signal === "string" ? (msg.signal as NodeJS.Signals) : null;
    this.markExited(job);
  }

  private markExited(job: LiveJob): void {
    if (job.exited || job.leaving) return;
    job.leaving = true;
    setTimeout(() => {
      job.cap.flush();
      try { job.child.stdout?.destroy(); } catch { /* */ }
      try { job.child.stderr?.destroy(); } catch { /* */ }
      job.exited = true;
      if (job.timer) { clearTimeout(job.timer); job.timer = null; }
      job.resolve();
    }, 40);
  }

  /** Tells the supervisor to end its box. If the supervisor is already dead, ends its process group from outside. */
  private stopJob(job: LiveJob): Promise<void> {
    if (job.killWait) return job.killWait;
    job.killWait = this.stopBody(job);
    return job.killWait;
  }

  private async stopBody(job: LiveJob): Promise<void> {
    try { job.control?.destroy(); } catch { /* */ }
    const deadline = Date.now() + 5500;
    while (Date.now() < deadline && procAlive(job.leader)) await delay(50);
    if (procAlive(job.leader)) {
      try { process.kill(-job.leader, "SIGKILL"); } catch { /* */ }
      try { process.kill(job.leader, "SIGKILL"); } catch { /* */ }
      const extra = Date.now() + 1000;
      while (Date.now() < extra && procAlive(job.leader)) await delay(50);
    }
    await job.gone;
    if (!job.reported) {
      job.reported = true;
      job.signal = job.signal ?? "SIGKILL";
      this.markExited(job);
    }
  }

  private async spawn(argv: readonly string[], timeoutMs: number): Promise<{ ok: true; job: LiveJob } | { ok: false; text: string }> {
    if (this.ended) return { ok: false, text: ENDED };
    if (!existsSync(SANDBOX_EXEC)) return { ok: false, text: "sandbox-exec is not on this Mac, so Code with Grok cannot start." };
    if (!existsSync(PERL)) return { ok: false, text: PERL_MISSING };
    if (this.ended) return { ok: false, text: ENDED };
    let dir: string;
    try {
      dir = mkdtempSync(path.join(realpathSync(tmpdir()), "codebox-"));
    } catch {
      return { ok: false, text: "The box could not store its profile, so it did not start." };
    }
    const file = path.join(dir, "profile.sb");
    const script = path.join(dir, "supervisor.pl");
    try {
      writeFileSync(file, this.profile, { mode: 0o600 });
      writeFileSync(script, SUPERVISOR_PL, { mode: 0o644 });
    } catch {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
      return { ok: false, text: "The box could not store its profile, so it did not start." };
    }
    const child = spawn(SANDBOX_EXEC, ["-f", file, PERL, script, String(process.pid), ...argv], {
      cwd: this.realFolder,
      env: boxedEnv(this.env),
      detached: true,
      stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
    });
    const leader = child.pid;
    const control = child.stdio[3];
    const status = child.stdio[4];
    if (leader === undefined || !control || !status || !("on" in control) || !("on" in status)) {
      try { if (leader !== undefined) process.kill(leader, "SIGKILL"); } catch { /* */ }
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
      return { ok: false, text: "The box could not start the program." };
    }
    this.seq += 1;
    const cap = new OutputCap();
    let resolve: () => void = () => {};
    let resolveGone: () => void = () => {};
    const done = new Promise<void>((r) => { resolve = r; });
    const gone = new Promise<void>((r) => { resolveGone = r; });
    const job: LiveJob = {
      id: `b${this.seq}`, leader, cap, status: null, signal: null, timedOut: false, exited: false,
      reported: false, unsafe: null, leaving: false, done, resolve, gone, resolveGone,
      timer: null, killWait: null, dir, control: control as Socket, child,
    };
    this.jobs.set(job.id, job);
    this.running.add(job);
    child.stdout?.on("data", (buf: Buffer) => { cap.push("out", buf); });
    child.stderr?.on("data", (buf: Buffer) => { cap.push("err", buf); });
    let pending = "";
    (status as Socket).on("data", (buf: Buffer) => {
      pending += buf.toString("utf8");
      let nl = pending.indexOf("\n");
      while (nl >= 0) {
        const line = pending.slice(0, nl);
        pending = pending.slice(nl + 1);
        this.onStatus(job, line);
        nl = pending.indexOf("\n");
      }
    });
    if (timeoutMs > 0) {
      job.timer = setTimeout(() => {
        job.timer = null;
        job.timedOut = true;
        void this.stopJob(job);
      }, timeoutMs);
    }
    let went = false;
    const wentAway = (): void => {
      if (went) return;
      went = true;
      this.running.delete(job);
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* */ }
      job.resolveGone();
    };
    child.on("error", () => {
      wentAway();
      if (!job.reported) {
        job.reported = true;
        this.markExited(job);
      }
    });
    // The status line can arrive in the same turn as the exit. Wait one beat before calling the exit a crash.
    child.on("exit", () => {
      setTimeout(() => {
        if (!job.reported && !job.killWait) killGroup(job.leader);
        wentAway();
        if (!job.reported) {
          job.reported = true;
          job.signal = job.signal ?? "SIGKILL";
          this.markExited(job);
        }
      }, 20);
    });
    return { ok: true, job };
  }

  private async waitJob(job: LiveJob): Promise<void> {
    await job.done;
    if (job.killWait) await job.killWait;
  }

  async run(input: CodeRunInput): Promise<CodeToolResult> {
    if (this.ended) return tool("run", ENDED, true, false);
    if (typeof input.command !== "string" || input.command.trim() === "") return tool("run", "Pass a command to run.", true, false);
    const line = oneLine(input.command);
    const background = input.background === true;
    const timeout = timeoutMsOf(input.timeout_seconds, background);
    if (!timeout.ok) return tool(line, timeout.text, true, false);
    const started = await this.spawn(["/bin/bash", "-c", input.command], timeout.ms);
    if (!started.ok) return tool(line, started.text, true, false);
    if (background) return tool(line, started.job.id, false, true);
    await this.waitJob(started.job);
    return tool(line, exitText(started.job), runFailed(started.job), true);
  }

  private find(id: string, line: string): LiveJob | CodeToolResult {
    if (this.ended) return tool(line, ENDED, true, false);
    if (typeof id !== "string" || id.length === 0) return tool(line, "Pass the id that code_run returned.", true, false);
    const job = this.jobs.get(id);
    if (!job) return tool(line, "There is no background command with that id. Start one with code_run and background true.", true, false);
    return job;
  }

  async output(input: CodeIdInput): Promise<CodeToolResult> {
    const line = `output ${oneLine(typeof input.id === "string" ? input.id : "")}`;
    const job = this.find(input.id, line);
    if ("isError" in job) return job;
    if (!job.exited) return tool(line, job.cap.text().length > 0 ? `running\n${job.cap.text()}` : "running", false, false);
    return tool(line, exitText(job), runFailed(job), false);
  }

  async stop(input: CodeIdInput): Promise<CodeToolResult> {
    const line = `stop ${oneLine(typeof input.id === "string" ? input.id : "")}`;
    const job = this.find(input.id, line);
    if ("isError" in job) return job;
    if (procAlive(job.leader) || !job.exited) await this.stopJob(job);
    if (!job.exited) await job.done;
    return tool(line, exitText(job), false, false);
  }

  private async helper(req: Record<string, unknown>, factsLine: string, changes: boolean): Promise<CodeToolResult> {
    if (this.ended) return tool(factsLine, ENDED, true, false);
    const id = randomBytes(4).toString("hex");
    const reqFile = path.join(this.realTemp, `req-${id}.json`);
    const resFile = path.join(this.realTemp, `res-${id}.json`);
    const body = { ...req, folder: this.realFolder };
    try {
      writeFileSync(reqFile, JSON.stringify(body));
    } catch {
      return tool(factsLine, "The file tool could not store its request. Try the call again.", true, false);
    }
    const started = await this.spawn([process.execPath, "-e", HELPER_JS, reqFile, resFile], 60_000);
    if (!started.ok) return tool(factsLine, started.text, true, false);
    await this.waitJob(started.job);
    let parsed: { text?: unknown; isError?: unknown } | null = null;
    try {
      parsed = JSON.parse(readFileSync(resFile, "utf8")) as { text?: unknown; isError?: unknown };
    } catch {
      parsed = null;
    }
    try { rmSync(reqFile, { force: true }); } catch { /* */ }
    try { rmSync(resFile, { force: true }); } catch { /* */ }
    if (!parsed || typeof parsed.text !== "string") return tool(factsLine, "The file tool did not finish. Try the call again.", true, false);
    const isError = parsed.isError === true;
    return tool(factsLine, parsed.text, isError, changes && !isError);
  }

  /** Runs the helper with the given path and no check in front of it. The kernel is the boundary. */
  helperDirect(input: FileHelperInput): Promise<CodeToolResult> {
    const req: Record<string, unknown> = { op: input.op, path: input.path };
    if (input.offset !== undefined) req.offset = input.offset;
    if (input.limit !== undefined) req.limit = input.limit;
    if (input.content !== undefined) req.content = input.content;
    if (input.old !== undefined) req.old = input.old;
    if (input.new !== undefined) req.newText = input.new;
    if (input.all !== undefined) req.all = input.all;
    if (input.depth !== undefined) req.depth = input.depth;
    if (input.pattern !== undefined) req.pattern = input.pattern;
    if (input.glob !== undefined) req.glob = input.glob;
    return this.helper(req, input.op, input.op === "write" || input.op === "edit");
  }

  private async file(op: FileHelperInput["op"], rawPath: string, factsLine: string, changes: boolean, extra: Record<string, unknown>): Promise<CodeToolResult> {
    const found = locate(this.realFolder, rawPath);
    if (!found.ok) return tool(factsLine, found.text, true, false);
    return this.helper({ op, path: found.abs, ...extra }, factsLine, changes);
  }

  async read(input: CodeReadInput): Promise<CodeToolResult> {
    if (this.ended) return tool("read", ENDED, true, false);
    if (input.offset !== undefined && (!Number.isInteger(input.offset) || input.offset < 1)) {
      return tool("read", "offset starts at line 1. Pass a line number of 1 or more.", true, false);
    }
    if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1)) {
      return tool("read", "limit has to be at least 1 line. Pass a positive number.", true, false);
    }
    const found = typeof input.path === "string" ? locate(this.realFolder, input.path) : { ok: false as const, text: "Pass a path inside the folder." };
    const line = found.ok ? `read ${oneLine(found.rel)}` : "read a path outside the folder";
    if (!found.ok) return tool(line, found.text, true, false);
    const extra: Record<string, unknown> = {};
    if (input.offset !== undefined) extra.offset = input.offset;
    if (input.limit !== undefined) extra.limit = Math.min(input.limit, 2000);
    return this.file("read", input.path, line, false, extra);
  }

  async write(input: CodeWriteInput): Promise<CodeToolResult> {
    if (this.ended) return tool("write", ENDED, true, false);
    if (typeof input.content !== "string") return tool("write", "Pass the file content as text.", true, false);
    const found = typeof input.path === "string" ? locate(this.realFolder, input.path) : { ok: false as const, text: "Pass a path inside the folder." };
    const line = found.ok ? `write ${oneLine(found.rel)}, ${lineCount(input.content)} lines` : "write a path outside the folder";
    if (!found.ok) return tool(line, found.text, true, false);
    return this.file("write", input.path, line, true, { content: input.content });
  }

  async edit(input: CodeEditInput): Promise<CodeToolResult> {
    if (this.ended) return tool("edit", ENDED, true, false);
    if (typeof input.old !== "string" || input.old.length === 0) return tool("edit", "Pass the text to replace.", true, false);
    if (typeof input.new !== "string") return tool("edit", "Pass the new text.", true, false);
    const found = typeof input.path === "string" ? locate(this.realFolder, input.path) : { ok: false as const, text: "Pass a path inside the folder." };
    const line = found.ok ? `edit ${oneLine(found.rel)}` : "edit a path outside the folder";
    if (!found.ok) return tool(line, found.text, true, false);
    const extra: Record<string, unknown> = { old: input.old, newText: input.new };
    if (input.all === true) extra.all = true;
    return this.file("edit", input.path, line, true, extra);
  }

  async list(input: CodeListInput): Promise<CodeToolResult> {
    if (this.ended) return tool("list", ENDED, true, false);
    if (input.depth !== undefined && (!Number.isInteger(input.depth) || input.depth < 1 || input.depth > 8)) {
      return tool("list", "depth has to be from 1 to 8. Pass a depth in that range.", true, false);
    }
    const raw = input.path === undefined || input.path === "" ? "." : input.path;
    const found = locate(this.realFolder, raw);
    const line = found.ok ? `list ${oneLine(found.rel)}` : "list a path outside the folder";
    if (!found.ok) return tool(line, found.text, true, false);
    const extra: Record<string, unknown> = {};
    if (input.depth !== undefined) extra.depth = input.depth;
    return this.file("list", raw, line, false, extra);
  }

  async search(input: CodeSearchInput): Promise<CodeToolResult> {
    if (this.ended) return tool("search", ENDED, true, false);
    if (typeof input.pattern !== "string" || input.pattern.length === 0) return tool("search", "Pass a regular expression to search for.", true, false);
    try { new RegExp(input.pattern); } catch { return tool(`search ${oneLine(input.pattern)}`, "That pattern is not a regular expression. Pass a valid pattern.", true, false); }
    const raw = input.path === undefined || input.path === "" ? "." : input.path;
    const found = locate(this.realFolder, raw);
    const line = `search ${oneLine(input.pattern)}`;
    if (!found.ok) return tool(line, found.text, true, false);
    if (found.rel === ".git" || found.rel.startsWith(".git/") || found.rel === "node_modules" || found.rel.startsWith("node_modules/") || found.rel === ".npm-cache" || found.rel.startsWith(".npm-cache/")) {
      return tool(line, "code_search skips .git, node_modules and .npm-cache. Pass a path outside those.", true, false);
    }
    const extra: Record<string, unknown> = { pattern: input.pattern };
    if (typeof input.glob === "string") extra.glob = input.glob;
    return this.file("search", raw, line, false, extra);
  }

  /** Ends every supervisor of this turn. A second call has nothing left to end. */
  async endAll(): Promise<void> {
    this.ended = true;
    for (const job of this.jobs.values()) {
      if (job.timer) { clearTimeout(job.timer); job.timer = null; }
    }
    await Promise.all([...this.running].map((job) => this.stopJob(job)));
  }
}
export async function openCodeTurn(input: BoxProfileInput & { env?: NodeJS.ProcessEnv }): Promise<{ ok: true; turn: CodeTurn } | BoxFail> {
  const built = buildBoxProfile(input);
  if (!built.ok) return built;
  const turn = new CodeTurn(built, boxEnvironment(input.env ?? process.env, {
    folder: built.realFolder, tempDir: built.realTemp, cacheDir: built.realCache,
  }));
  return { ok: true, turn };
}

export async function endAll(turn: CodeTurn): Promise<void> {
  await turn.endAll();
}

export async function code_run(turn: CodeTurn, input: CodeRunInput): Promise<CodeToolResult> {
  return turn.run(input);
}
export async function code_output(turn: CodeTurn, input: CodeIdInput): Promise<CodeToolResult> {
  return turn.output(input);
}
export async function code_stop(turn: CodeTurn, input: CodeIdInput): Promise<CodeToolResult> {
  return turn.stop(input);
}
export async function code_read(turn: CodeTurn, input: CodeReadInput): Promise<CodeToolResult> {
  return turn.read(input);
}
export async function code_write(turn: CodeTurn, input: CodeWriteInput): Promise<CodeToolResult> {
  return turn.write(input);
}
export async function code_edit(turn: CodeTurn, input: CodeEditInput): Promise<CodeToolResult> {
  return turn.edit(input);
}
export async function code_list(turn: CodeTurn, input: CodeListInput): Promise<CodeToolResult> {
  return turn.list(input);
}
export async function code_search(turn: CodeTurn, input: CodeSearchInput): Promise<CodeToolResult> {
  return turn.search(input);
}

/** The file helper, past the tool's path check, so a test can show the kernel refusing the write. */
export function runFileHelper(turn: CodeTurn, input: FileHelperInput): Promise<CodeToolResult> {
  return turn.helperDirect(input);
}
