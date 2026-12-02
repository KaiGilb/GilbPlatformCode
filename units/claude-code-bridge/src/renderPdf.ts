/**
 * render_pdf (0.5.2): the bridge, which runs OUTSIDE the OS sandbox, prints one HTML file of a project to a PDF with the person's own Google Chrome.
 *
 * WHY the bridge does it: Chrome cannot start inside the sandbox (Seatbelt blocks its Mach ports and its singleton socket), and the sandbox is not widened.
 * So the agent asks, and the bridge prints. WHY it is locked down: the bridge is outside the sandbox, so the HTML (written by the agent, or fetched by it) must
 * not be able to reach anything the sandbox keeps from the agent: no file:// page, no network, no local server, nothing outside a private copy of its own folder.
 *
 * How the lock works, in order: the file is checked (a plain .html inside the project, not a protected place); its folder tree is COPIED into a folder the
 * bridge owns; ONE tiny http server on 127.0.0.1 acts as Chrome's PROXY (never as a page origin) and answers only GET/HEAD for the fake host report.invalid under
 * a random token, from that copy; everything else, CONNECT included, is 403. Chrome is told to send even loopback through the proxy, and to resolve no name.
 *
 * Everything here is pure or takes its effects as arguments, so a test can drive each part. bridge.ts only wires it (the tool, the budget, the log line).
 * Build note: scripts/build-bridge.mjs inlines this file into bridge/bridge.mjs; it may import only node built-ins that bridge.ts already has in scope.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import http from "node:http";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import type { AddressInfo } from "node:net";

/** The tool's name, as the agent sees it. */
export const RENDER_PDF_TOOL = "render_pdf";
/** Every cap in one place, so a test can lower one and a refusal can name it. */
export const RENDER_LIMITS = {
  htmlBytes: 20 * 1024 * 1024,
  files: 500,
  copyBytes: 50 * 1024 * 1024,
  depth: 6,
  pdfBytes: 100 * 1024 * 1024,
  timeoutMs: 60_000,
  virtualTimeMs: 10_000,
  nameMax: 80,
  suffixMax: 50,
};
export type RenderLimits = typeof RENDER_LIMITS;
/** The fake host the page lives on. ".invalid" never resolves (RFC 6761), so even a leak past the proxy has nowhere to go. */
export const RENDER_HOST = "report.invalid";
const NAME_OK = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,79}$/;

/** What the agent reads (the tool list). */
export const renderPdfDescription = "Make a PDF from an HTML file in this project. The bridge prints it with Google Chrome outside the sandbox, with no network: the page can use only files from its own folder (CSS, images, fonts, scripts); anything from the internet does not load, so inline or copy it into the folder. Scripts do not run in the page: draw charts as inline SVG or CSS. The PDF is saved in reports/ and never overwrites a file. Use this instead of running Chrome, Playwright, WeasyPrint or pandoc yourself: they cannot run in the sandbox.";
export const renderPdfSchema = {
  type: "object", additionalProperties: false, required: ["file"],
  properties: {
    file: { type: "string", description: "Path of an .html or .htm file, relative to the project folder or absolute inside it." },
    name: { type: "string", description: "Base name of the PDF (letters, digits, dot, dash, underscore; 1 to 80 characters; no leading dot). Default: the HTML file's name." },
  },
};

/** One refusal: one plain sentence, shown to the agent as an error. */
export class RenderRefusal extends Error {}
const refuse = (m: string): never => { throw new RenderRefusal(m); };

/** What the proxy answered, for the tests and for nothing else: the token is never kept. */
export interface ProxyRequest { method: string; host: string; path: string; status: number; allowed: boolean }

// ---- step 1: the file ----------------------------------------------------------------------------------------------------
const insideDir = (child: string, dir: string) => child === dir || child.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** The base name of the PDF: the given one, checked; or, when none was given, the HTML's own name with every other character turned into "-". */
export function pdfName(given: unknown, htmlBase: string): string {
  if (given !== undefined) {
    // An explicit name is checked, never cleaned up: the agent is told what is allowed rather than getting a different name than it asked for.
    if (typeof given !== "string" || !NAME_OK.test(given)) return refuse("The name may use only letters, digits, dot, dash and underscore, 1 to 80 characters, and may not start with a dot.");
    return given;
  }
  const stem = htmlBase.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[.-]+/, "").slice(0, RENDER_LIMITS.nameMax);
  return stem === "" ? "report" : stem;
}

export interface CheckedHtml { real: string; project: string; size: number }
/** Resolve `file` against the project, and refuse anything but a plain HTML file inside it that is not a protected place. */
export function checkHtml(project: string, file: unknown, protectedHit: (p: string) => string | null, limits: RenderLimits = RENDER_LIMITS): CheckedHtml {
  if (typeof file !== "string" || file === "" || file.includes("\0")) return refuse("Give the path of an .html file in this project.");
  let projectReal: string;
  try { projectReal = fs.realpathSync.native(project); } catch { return refuse("The project folder is not there."); }
  const lex = path.resolve(project, file);
  let lst: fs.Stats;
  try { lst = fs.lstatSync(lex); } catch { return refuse("That file does not exist."); }
  // The file itself may not be a link: a link inside the project that points out is the classic way to make the bridge read what the sandbox may not.
  if (lst.isSymbolicLink()) return refuse("That file is a link; give the real file.");
  if (!lst.isFile()) return refuse("That is not a regular file.");
  let real: string;
  try { real = fs.realpathSync.native(lex); } catch { return refuse("That file does not exist."); }
  // A link in a FOLDER above the file is caught here: the real place must still be inside the project's real place.
  if (!insideDir(real, projectReal) || real === projectReal) return refuse("The file must be inside the project folder.");
  const hit = protectedHit(lex) ?? protectedHit(real);
  if (hit) return refuse(`This place is protected: ${hit}.`);
  if (!/\.html?$/i.test(real)) return refuse("Only an .html or .htm file can be printed.");
  if (path.basename(real).startsWith(".")) return refuse("The HTML file's name may not start with a dot.");
  if (lst.size > limits.htmlBytes) return refuse(`The HTML file is larger than ${limits.htmlBytes / (1024 * 1024)} MB.`);
  return { real, project: projectReal, size: lst.size };
}

// ---- step 2: the copy ----------------------------------------------------------------------------------------------------
/** macOS: refuse a link in ANY part of the path (used INSTEAD of O_NOFOLLOW: together they give EINVAL). Same constant as the preview copy. */
const O_NOFOLLOW_ANY = process.platform === "darwin" ? 0x20000000 : 0;
export interface CopiedSite { root: string; entry: string; files: number; bytes: number }

/**
 * Copy the HTML file and the regular files of its own folder tree into `dest` (a new folder the bridge owns). Links, dotfiles, dot-folders, node_modules and
 * hard-linked files are skipped, never followed. WHY a copy and WHY open without following links: the agent may swap a file for a link while this runs, and
 * the bridge is outside the sandbox. Over a cap: refuse, and name the cap.
 */
export function copySite(htmlReal: string, dest: string, limits: RenderLimits = RENDER_LIMITS): CopiedSite {
  const srcRoot = path.dirname(htmlReal);
  fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
  let files = 0;
  let bytes = 0;
  const changed = () => new RenderRefusal("The folder changed while it was being copied. Try again.");
  const copyOne = (src: string, to: string, lst: fs.Stats) => {
    const fd = fs.openSync(src, fs.constants.O_RDONLY | (O_NOFOLLOW_ANY || (fs.constants.O_NOFOLLOW ?? 0)));
    let out = -1;
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.dev !== lst.dev || st.ino !== lst.ino) throw changed();
      if (st.nlink > 1) return; // a hard link may be a second name for a file outside the project
      if (!insideDir(fs.realpathSync.native(src), srcRoot)) throw changed();
      out = fs.openSync(to, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o600);
      const buf = Buffer.allocUnsafe(64 * 1024);
      for (;;) {
        const n = fs.readSync(fd, buf, 0, buf.length, null);
        if (n === 0) break;
        // Counted as it is read, not from the size: a file that grows while it is copied still meets the cap.
        bytes += n;
        if (bytes > limits.copyBytes) throw new RenderRefusal(`The folder is larger than ${limits.copyBytes / (1024 * 1024)} MB (the size cap).`);
        fs.writeSync(out, buf, 0, n);
      }
      files += 1;
      if (files > limits.files) throw new RenderRefusal(`The folder holds more than ${limits.files} files (the file-count cap).`);
    } finally {
      fs.closeSync(fd);
      if (out >= 0) fs.closeSync(out);
    }
  };
  const walk = (from: string, to: string, depth: number) => {
    if (depth > limits.depth) throw new RenderRefusal(`The folder is nested deeper than ${limits.depth} levels (the depth cap).`);
    fs.mkdirSync(to, { recursive: true, mode: 0o700 });
    for (const e of fs.readdirSync(from, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      // .pdf: reports/ collects every PDF this tool makes; copied, they would soon fill the size cap and refuse every later run. A page never needs one.
      if (e.name.startsWith(".") || e.name === "node_modules" || /\.pdf$/i.test(e.name)) continue;
      const src = path.join(from, e.name);
      const lst = fs.lstatSync(src);
      if (lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) walk(src, path.join(to, e.name), depth + 1);
      else if (lst.isFile()) copyOne(src, path.join(to, e.name), lst);
    }
  };
  try {
    walk(srcRoot, dest, 0);
  } catch (e) {
    if (e instanceof RenderRefusal) throw e;
    throw changed(); // a file or folder vanished or turned into a link under the copy
  }
  const entry = path.basename(htmlReal);
  if (!fs.lstatSync(path.join(dest, entry), { throwIfNoEntry: false })?.isFile()) return refuse("The HTML file could not be copied (it may be a hard link).");
  return { root: dest, entry, files, bytes };
}

// ---- step 3: the proxy ----------------------------------------------------------------------------------------------------
const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", svg: "image/svg+xml",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  json: "application/json; charset=utf-8",
};
export const mimeOf = (file: string): string => MIME[path.extname(file).slice(1).toLowerCase()] ?? "application/octet-stream";

/**
 * The second layer behind "no scripts" (--blink-settings=scriptEnabled=false): even if a script ran, it could not run, connect or start a worker. Images, styles and fonts stay
 * allowed; they can only reach the proxy anyway. WHY both: WebRTC (STUN/TURN over UDP) goes around the proxy and carried page text out (QA of PR 331, D1); a page with no script has no
 * RTCPeerConnection, fetch, WebSocket or timer.
 * frame-src and child-src 'self': a data:, blob: or about:srcdoc frame could hold its own document, which might not inherit this policy.
 * sandbox allow-same-origin: A meta refresh would replace the page before Chrome prints it. Without allow-scripts, sandbox blocks it for every target. allow-same-origin keeps
 * the page's own styles and fonts loading. Never add allow-scripts (it turns meta refresh back on), allow-top-navigation*, allow-popups or allow-forms.
 */
export const PAGE_CSP = "script-src 'none'; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'self'; child-src 'self'; sandbox allow-same-origin";

export interface Proxy { port: number; close(): Promise<void> }
/**
 * Start the one proxy. It answers ONLY GET and HEAD with an absolute address whose host is exactly report.invalid and whose path starts with /<token>/ and leads
 * to a regular file inside the copy. Everything else is 403, and nothing says why (a page must learn nothing from a refusal).
 */
export function startProxy(copyRoot: string, token: string, record?: ProxyRequest[]): Promise<Proxy> {
  const rootWithSep = copyRoot.endsWith(path.sep) ? copyRoot : copyRoot + path.sep;
  /** The file this address maps to, or null. The decoded path is checked, not only the raw one: %2e%2e is `..` too. */
  const fileFor = (raw: string): string | null => {
    let u: URL;
    try { u = new URL(raw); } catch { return null; }
    if (u.protocol !== "http:" || u.host !== RENDER_HOST || u.username !== "" || u.password !== "") return null;
    const prefix = `/${token}/`;
    if (!u.pathname.startsWith(prefix)) return null;
    let rel: string;
    try { rel = decodeURIComponent(u.pathname.slice(prefix.length)); } catch { return null; }
    if (rel === "" || rel.includes("\0") || rel.includes("\\")) return null;
    const segs = rel.split("/");
    if (segs.some((s) => s === ".." || s === "." || s === "")) return null;
    const file = path.join(copyRoot, ...segs);
    if (!file.startsWith(rootWithSep)) return null;
    return file;
  };
  const server = http.createServer((req, res) => {
    const method = req.method ?? "";
    const raw = req.url ?? "";
    // The log keeps the host and path with the token cut out; never the whole address.
    let host = "";
    let shown = "";
    try { const u = new URL(raw); host = u.host; shown = u.pathname.split(token).join("<token>"); } catch { shown = "(not an address)"; }
    const done = (status: number, allowed: boolean) => { record?.push({ method, host, path: shown, status, allowed }); };
    const no = () => { done(403, false); res.writeHead(403, { "content-type": "text/plain", "cache-control": "no-store" }); res.end("no"); };
    if (method !== "GET" && method !== "HEAD") return no();
    const file = fileFor(raw);
    if (!file) return no();
    fs.promises.lstat(file).then((st) => {
      if (!st.isFile()) return no();
      return fs.promises.readFile(file).then((data) => {
        done(200, true);
        res.writeHead(200, { "content-type": mimeOf(file), "content-length": data.length, "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": PAGE_CSP });
        res.end(method === "HEAD" ? undefined : data);
      });
    }).catch(() => no());
  });
  // WHY the error listeners below: after a "connect" or "upgrade" event Node hands the raw socket over and REMOVES its own error listener from it. Chrome resets such a
  // socket when it gives up (ECONNRESET on read); with no listener that is an uncaught exception, and the bridge has no handler, so the whole process and every running job would die (batch X1).
  const ignoreSocketError = () => { /* a reset by the peer: nothing to report, the socket is closed */ };
  // CONNECT is how a browser asks a proxy for https or a websocket: refused outright, so neither can work.
  server.on("connect", (req, socket) => {
    socket.on("error", ignoreSocketError);
    record?.push({ method: "CONNECT", host: String(req.url ?? ""), path: "", status: 403, allowed: false });
    socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
  });
  // An upgrade request (websocket without CONNECT) gets the same.
  server.on("upgrade", (req, socket) => {
    socket.on("error", ignoreSocketError);
    record?.push({ method: req.method ?? "", host: "", path: "(upgrade)", status: 403, allowed: false });
    socket.end("HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
  });
  server.on("clientError", (_e, socket) => { socket.destroy(); });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    // 127.0.0.1 and port 0: loopback only, a port the system picks.
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }),
      });
    });
  });
}

// ---- step 4 and 5: Chrome ----------------------------------------------------------------------------------------------------
/** The Chrome to use, found without downloading anything; null when there is none. A Windows computer is refused by the caller first. */
export function findChrome(platform: string, pathEnv: string, executable: (p: string) => boolean): string | null {
  if (platform === "darwin") {
    for (const p of ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]) if (executable(p)) return p;
    return null;
  }
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    for (const dir of pathEnv.split(path.delimiter)) {
      if (!dir) continue;
      const p = path.join(dir, name);
      if (executable(p)) return p;
    }
  }
  return null;
}
const isExecutable = (p: string) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };

/** The arguments, exactly. Each one is here for a reason; see the comments. */
export function chromeArgs(o: { proxyPort: number; profile: string; pdf: string; url: string; virtualTimeMs?: number }): string[] {
  return [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    // A fresh profile must never touch the macOS Keychain or show a Keychain prompt: a mock keychain, and Chrome's own basic password store.
    "--use-mock-keychain", "--password-store=basic",
    // No background traffic of Chrome's own (updates, sync, translate, hints): the only traffic is the page's, and that goes to the proxy.
    "--disable-background-networking", "--disable-sync", "--disable-component-update", "--disable-features=Translate,MediaRouter,OptimizationHints",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    // NOT here: --blink-settings=scriptEnabled=false. Measured 2026-11-30: with it headless Chrome never writes the PDF ("Chrome did not make a PDF"). No scripts is done by the
    // proxy's content-security-policy header instead (PAGE_CSP).
    `--proxy-server=http://127.0.0.1:${o.proxyPort}`,
    // "<-loopback>" REMOVES Chrome's built-in rule that loopback skips the proxy, so 127.0.0.1 and localhost also reach our proxy and get a 403.
    "--proxy-bypass-list=<-loopback>",
    // No name resolves: a page cannot reach a host that way even if something slipped past the proxy. EXCLUDE 127.0.0.1 is needed: without it the rule also
    // maps Chrome's own connection to our proxy and every page fails with ERR_PROXY_CONNECTION_FAILED (measured with Chrome on macOS, 2026-11-30).
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    `--user-data-dir=${o.profile}`,
    "--no-pdf-header-footer",
    `--print-to-pdf=${o.pdf}`,
    `--virtual-time-budget=${o.virtualTimeMs ?? RENDER_LIMITS.virtualTimeMs}`,
    o.url,
  ];
}

/** The last part of Chrome's stderr that is kept in memory, whatever Chrome writes. */
export const STDERR_KEEP_BYTES = 16 * 1024;
/** How long a run waits, at most, for the last stderr bytes after Chrome's main process ended. */
const STDERR_END_WAIT_MS = 250;

/** What one Chrome run left behind. `stderrTail` holds at most STDERR_KEEP_BYTES; `stderrBytes` counts everything that was written. */
export interface ChromeRun { timedOut: boolean; code: number | null; signal: NodeJS.Signals | null; elapsed: number; stderrTail: Buffer; stderrBytes: number }

/**
 * Run Chrome; SIGKILL its whole process group at the timeout. `timedOut` is true when it was killed for time, false when it ended by itself.
 * WHY the run ends on 'exit' and not on 'close': stderr is a pipe now, and a Chrome helper that holds it open would keep 'close' from ever coming.
 * The pipe is always drained, so Chrome never blocks on a full pipe.
 */
export function runChrome(bin: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, spawnFn: typeof spawn = spawn, signal?: AbortSignal): Promise<ChromeRun> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    // No shell. detached: its own process group, so the kill takes Chrome's helper processes too. stdin and stdout stay closed; only stderr is read.
    const child: ChildProcess = spawnFn(bin, args, { cwd, env, stdio: ["ignore", "ignore", "pipe"], detached: true });
    // A stand-in child in a test may have no stderr.
    const err = child.stderr ?? null;
    let timedOut = false;
    let settled = false;
    let tail = Buffer.alloc(0);
    let stderrBytes = 0;
    err?.on("data", (chunk: Buffer | string) => {
      const b = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      stderrBytes += b.length;
      tail = Buffer.concat([tail, b]);
      if (tail.length > STDERR_KEEP_BYTES) tail = tail.subarray(tail.length - STDERR_KEEP_BYTES);
    });
    // A read error on the pipe must not become an uncaught error: the run just has less to tell.
    err?.on("error", () => { /* nothing to do: the pipe is destroyed when the run ends */ });
    const killGroup = () => { try { if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* already gone */ } } };
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, timeoutMs);
    // The bridge is closing: Chrome must not outlive it.
    signal?.addEventListener("abort", killGroup, { once: true });
    child.once("error", (e) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", killGroup);
      err?.destroy();
      if (!settled) { settled = true; reject(e); }
    });
    child.once("exit", (code, sig) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", killGroup);
      // Helpers that outlive the main process are stopped too. That also closes the pipe they held, so the last stderr bytes arrive at once.
      try { if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL"); } catch { /* none left */ }
      let wait: NodeJS.Timeout | undefined;
      const finish = () => {
        if (wait) clearTimeout(wait);
        err?.destroy();
        if (settled) return;
        settled = true;
        resolve({ timedOut, code, signal: sig, elapsed: Date.now() - started, stderrTail: tail, stderrBytes });
      };
      if (!err || err.readableEnded || err.destroyed) return finish();
      // A helper that left the group may still hold the pipe: wait for 'end' a short time, never longer.
      wait = setTimeout(finish, STDERR_END_WAIT_MS);
      err.once("end", finish);
      err.once("close", finish);
    });
  });
}

const LEVEL_RE = /(?:^|:)(INFO|WARNING|ERROR|FATAL|VERBOSE\d{1,2}):(.+)$/;
const FILE_OK = /^[A-Za-z0-9_]{1,60}\.(cc|mm|h)$/;

/**
 * Turn Chrome's stderr into marks, by allowlist. WHY: stderr can carry page text, URLs and paths, and the log must carry none of them. A line is kept only when it has Chrome's
 * log prefix, and then only the level, the base file name, the line number, "net_error <n>" and a last "(<errno>)" are copied out. Every other line is counted, never copied.
 */
function stderrMarks(tail: Buffer): { marks: string[]; dropped: number } {
  const marks: string[] = [];
  let dropped = 0;
  for (const raw of tail.toString("latin1").split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line === "") continue;
    const mark = markOf(line);
    if (mark) marks.push(mark); else dropped += 1;
  }
  return { marks, dropped };
}
/** One line to one mark, or null. Both prefix forms: "[pid:tid:time:LEVEL:file.cc(12)]" and "[...:LEVEL:dir/file.cc:12]". */
function markOf(line: string): string | null {
  const m = /^\[([^\]]*)\] ?(.*)$/.exec(line);
  if (!m) return null;
  const lv = LEVEL_RE.exec(m[1] ?? "");
  if (!lv) return null;
  const where = /^(.*?)(?:\((\d{1,7})\)|:(\d{1,7}))$/.exec(lv[2] ?? "");
  if (!where) return null;
  const file = (where[1] ?? "").split(/[\\/]/).pop() ?? "";
  // This also drops every CONSOLE line: "CONSOLE" is not a source file name.
  if (!FILE_OK.test(file)) return null;
  let mark = `${lv[1]}:${file}:${where[2] ?? where[3]}`;
  const msg = m[2] ?? "";
  const ne = /\bnet_error[ =:]+(-?\d{1,6})\b/.exec(msg);
  if (ne) mark += ` net_error ${ne[1]}`;
  const en = /\((-?\d{1,5})\)\s*$/.exec(msg);
  if (en) mark += ` (${en[1]})`;
  return mark;
}
/** At most this many marks go in the log line (the last ones: the end of the run is what explains it). */
const MARKS_MAX = 20;
/**
 * The one log line for "Chrome did not make a PDF.": how Chrome ended and what it left. Only numbers, fixed words and allowlisted marks: never a path, a URL or page text.
 * `size` is the output file's size, or null when there was no file. Length: at most about 2.6 KB (20 marks of at most 110 characters, plus the fixed fields).
 */
function noPdfLine(projectName: string, run: ChromeRun, size: number | null): string {
  const { marks, dropped } = stderrMarks(run.stderrTail);
  return `render_pdf: project=${projectName} no_pdf code=${run.code ?? "none"} signal=${run.signal ?? "none"} timeout_kill=${run.timedOut ? "yes" : "no"} ms=${run.elapsed}`
    + ` out_file=${size === null ? "no" : "yes"} out_bytes=${size ?? 0} stderr_bytes=${run.stderrBytes} stderr_dropped=${dropped} marks=${marks.slice(-MARKS_MAX).join(";") || "none"}`;
}

// ---- step 6 and 7: the result ----------------------------------------------------------------------------------------------------
/** The number of pages: matches of /Type /Page (and not /Pages) in the raw bytes. Good enough for Chrome's own output, which writes each page dictionary as plain text; not a PDF parser. */
export function countPages(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
}

/**
 * Save the PDF as <project>/reports/<name>.pdf and never over a file: <name>.pdf, then <name>-2.pdf ... <name>-50.pdf, each created with O_EXCL (flag "wx"),
 * which also refuses a name that is already a link. Returns the path relative to the project.
 */
export function saveReport(projectReal: string, name: string, bytes: Buffer, writeBlock: (p: string) => string | null, limits: RenderLimits = RENDER_LIMITS): string {
  const dir = path.join(projectReal, "reports");
  try { fs.mkdirSync(dir, { mode: 0o755 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") return refuse("The reports folder could not be made."); }
  // reports may exist as a link (the agent can make one): its real place must still be inside the project, and a place the sandbox may write.
  let real: string;
  try { real = fs.realpathSync.native(dir); } catch { return refuse("The reports folder could not be read."); }
  if (!insideDir(real, projectReal) || real === projectReal) return refuse("The reports folder must be inside the project folder.");
  if (!fs.statSync(real).isDirectory()) return refuse("reports is not a folder.");
  const why = writeBlock(real) ?? writeBlock(path.join(real, `${name}.pdf`));
  if (why) return refuse(why);
  for (let i = 1; i <= limits.suffixMax; i++) {
    const file = path.join(real, i === 1 ? `${name}.pdf` : `${name}-${i}.pdf`);
    let fd: number;
    try {
      // macOS: O_NOFOLLOW_ANY refuses a link in ANY part of the path, so a reports/ (or a folder above it) swapped for a link after the check above cannot send
      // the PDF elsewhere. Linux: "wx" (O_EXCL) refuses only a link in the LAST part; the folder race between the check and the open is a known limit there.
      fd = O_NOFOLLOW_ANY ? fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW_ANY, 0o644) : fs.openSync(file, "wx", 0o644);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      return refuse("The PDF could not be saved in reports/.");
    }
    try { fs.writeSync(fd, bytes); } finally { fs.closeSync(fd); }
    return path.join("reports", path.basename(file));
  }
  return refuse(`There are already ${limits.suffixMax} PDFs with the name ${name} in reports/; give another name.`);
}

// ---- the whole run ----------------------------------------------------------------------------------------------------
export interface RenderDeps {
  /** The turn's project folder, and its name (for the log line only). */
  project: string;
  projectName: string;
  /** A folder the bridge owns and a sandboxed turn can neither read nor write; this run makes one new folder inside it and removes that folder at the end. */
  ownRoot: string;
  protectedHit: (p: string) => string | null;
  writeBlock: (p: string) => string | null;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  /** Test hooks: a fixed Chrome path, lower caps, the proxy's request record, a stand-in for spawn. */
  chrome?: string | null;
  limits?: Partial<RenderLimits>;
  requests?: ProxyRequest[];
  spawnFn?: typeof spawn;
  /** Aborted when the bridge closes: Chrome is killed then. */
  signal?: AbortSignal;
  log?: (line: string) => void;
  now?: () => number;
}
export interface RenderAnswer { text: string; isError: boolean }

export async function renderPdf(input: unknown, d: RenderDeps): Promise<RenderAnswer> {
  const limits: RenderLimits = { ...RENDER_LIMITS, ...d.limits };
  const now = d.now ?? Date.now;
  const t0 = now();
  const platform = d.platform ?? process.platform;
  const args = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  let own = "";
  let proxy: Proxy | null = null;
  try {
    const html = checkHtml(d.project, args.file, d.protectedHit, limits);
    const name = pdfName(args.name, path.basename(html.real));
    if (platform === "win32") return refuse("Making a PDF is not available on Windows yet.");
    own = fs.mkdtempSync(path.join(d.ownRoot, "pdf-"));
    const site = copySite(html.real, path.join(own, "site"), limits);
    const token = crypto.randomBytes(16).toString("hex");
    proxy = await startProxy(site.root, token, d.requests);
    const chrome = d.chrome !== undefined ? d.chrome : findChrome(platform, d.env?.PATH ?? process.env.PATH ?? "", isExecutable);
    if (!chrome) return refuse("Google Chrome is not installed on this computer.");
    const out = path.join(own, "out.pdf");
    const url = `http://${RENDER_HOST}/${token}/${site.entry.split("/").map(encodeURIComponent).join("/")}`;
    const profile = path.join(own, "profile");
    fs.mkdirSync(profile, { mode: 0o700 });
    const run = await runChrome(chrome, chromeArgs({ proxyPort: proxy.port, profile, pdf: out, url, virtualTimeMs: limits.virtualTimeMs }), own, d.env ?? process.env, limits.timeoutMs, d.spawnFn, d.signal);
    if (run.timedOut) return refuse(`The PDF took longer than ${Math.round(limits.timeoutMs / 1000)} seconds.`);
    const st = fs.lstatSync(out, { throwIfNoEntry: false });
    if (!st?.isFile()) { d.log?.(noPdfLine(d.projectName, run, null)); return refuse("Chrome did not make a PDF."); }
    if (st.size > limits.pdfBytes) return refuse(`The PDF is larger than ${limits.pdfBytes / (1024 * 1024)} MB.`);
    const bytes = fs.readFileSync(out);
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") { d.log?.(noPdfLine(d.projectName, run, bytes.length)); return refuse("Chrome did not make a PDF."); }
    const pages = countPages(bytes);
    const saved = saveReport(html.project, name, bytes, d.writeBlock, limits);
    // One line, no paths outside the project and none of the page's content.
    d.log?.(`render_pdf: project=${d.projectName} pages=${pages} bytes=${bytes.length} ms=${now() - t0}`);
    return { text: JSON.stringify({ pdf: saved, pages, bytes: bytes.length }), isError: false };
  } catch (e) {
    if (e instanceof RenderRefusal) return { text: e.message, isError: true };
    d.log?.(`render_pdf: project=${d.projectName} failed ms=${now() - t0}`);
    return { text: "The PDF could not be made.", isError: true };
  } finally {
    // The bridge's own folder: removed whole, even after a refusal or a kill. The proxy is stopped first so nothing is still reading from it.
    try { await proxy?.close(); } catch { /* already closed */ }
    if (own) try { fs.rmSync(own, { recursive: true, force: true }); } catch { /* swept at the next start */ }
  }
}
