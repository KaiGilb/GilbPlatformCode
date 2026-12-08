/**
 * run_apple_app (0.5.12): the bridge, which runs OUTSIDE the OS sandbox, builds a project's Xcode project for the iOS Simulator, starts the app there and
 * returns the end of the build log and a screenshot.
 *
 * WHY the bridge does it: the sandbox blocks the Simulator's service (CoreSimulatorService) and Xcode's cache folders, and the sandbox is not widened.
 * So the agent asks and the bridge builds and runs.
 *
 * WHAT THIS CANNOT PROMISE: xcodebuild runs the project's Run Script build phases, and the app runs as the person's own process. Both are code the agent
 * wrote, running with the person's rights, outside the sandbox. That is why nothing runs until the person has said yes ONCE for the project (the grant "tool.apple-run",
 * kept and checked again like the setting grants, see settingGrants.ts), and why the grant card says it in plain words. The locks below narrow WHAT the bridge itself
 * asks Xcode to do (Simulator only, no signing, no archive, no device, build products in a folder the bridge owns, caps on time and output, one run at a time per project,
 * a trimmed environment). They do not sandbox the build scripts.
 *
 * Everything here is pure or takes its effects as arguments (deps.exec), so a test can drive each part. bridge.ts only wires it.
 * Build note: scripts/build-bridge.mjs inlines this file into bridge/bridge.mjs; it may import only node built-ins that bridge.ts already has in scope.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

/** The tool's name, as the agent sees it. */
export const APPLE_RUN_TOOL = "run_apple_app";
/** The name of the once-per-project grant (a tool grant, NOT a sandbox setting: it is not in ALLOWED and is never merged into the sandbox). */
export const APPLE_RUN_GRANT = "tool.apple-run";
/** The words of the card the person sees (Kai, 2026-12-08, q54.1). The app shows exactly this. */
export const APPLE_RUN_CARD = "Let this project build and run Apple apps on your Mac; the app and its build scripts run with your rights";

/** Every cap in one place, so a test can lower one and a refusal can name it. */
export const APPLE_LIMITS = {
  buildMs: 10 * 60_000,
  /** Waiting for the Simulator to be ready. A device never started before migrates its data on first start, which took about 8 minutes on 2026-12-08. */
  bootMs: 10 * 60_000,
  /** Each of install, launch and screenshot, and the list calls. */
  stepMs: 2 * 60_000,
  settleMs: 2_000,
  logLines: 60,
  logBytes: 8 * 1024,
  /** What a child may print before the bridge stops keeping it (only the end is kept, but the count is capped). */
  captureBytes: 64 * 1024 * 1024,
  shotBytes: 4 * 1024 * 1024,
  nameMax: 80,
  suffixMax: 50,
};
export type AppleLimits = typeof APPLE_LIMITS;

/** What the agent reads (the tool list). */
export const appleRunDescription = "Build this project's Xcode project (.xcodeproj or .xcworkspace) for the iOS Simulator, start the app there and return the end of the build log, the bundle id and a screenshot. The bridge does it outside the sandbox, where Xcode and the Simulator cannot run. Simulator only: no code signing, no device, no archive, no App Store. The first call in a project waits for the person to say yes once (it answers 'waiting for the person': stop the turn and say so); after that it runs. The screenshot is saved in reports/ and shown to you. Use this instead of running xcodebuild or xcrun yourself: they cannot run in the sandbox.";
export const appleRunSchema = {
  type: "object", additionalProperties: false, required: ["path"],
  properties: {
    path: { type: "string", description: "Path of the .xcodeproj or .xcworkspace, relative to the project folder or absolute inside it." },
    scheme: { type: "string", description: "Name of the scheme to build. Default: the only scheme, or the one named like the project." },
    device: { type: "string", description: "Name of an installed Simulator device, for example 'iPhone 17'. Default: the newest iPhone." },
  },
};

/** One refusal: one plain sentence, shown to the agent as an error. */
export class AppleRefusal extends Error {}
const refuse = (m: string): never => { throw new AppleRefusal(m); };
const insideDir = (child: string, dir: string) => child === dir || child.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** Names the bridge keeps: a project name for the derived-data folder. */
const PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A scheme name: printable, no leading dash, no control character. It must ALSO be one xcodebuild lists; this only keeps odd text out of the error messages. */
const SCHEME_RE = /^[A-Za-z0-9_.+][A-Za-z0-9 _.+()-]{0,79}$/;

// ---- the input -------------------------------------------------------------------------------------------------------
export interface AppleInput { path: string; scheme?: string; device?: string }
/** Only path, scheme and device: any other field (args, destination, archive, configuration, signing...) is refused, never ignored and never passed on. */
export function checkInput(input: unknown): AppleInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) return refuse("Give the path of an .xcodeproj or .xcworkspace in this project.");
  const a = input as Record<string, unknown>;
  const extra = Object.keys(a).filter((k) => k !== "path" && k !== "scheme" && k !== "device");
  if (extra.length > 0) return refuse(`This tool takes only path, scheme and device; it cannot take: ${extra.join(", ")}. It builds for the Simulator with no signing and never archives or targets a device.`);
  if (typeof a.path !== "string" || a.path === "" || a.path.includes("\0") || a.path.length > 1024) return refuse("Give the path of an .xcodeproj or .xcworkspace in this project.");
  if (a.scheme !== undefined && (typeof a.scheme !== "string" || !SCHEME_RE.test(a.scheme))) return refuse("The scheme is a plain name (letters, digits, space, dot, dash, underscore; no leading dash).");
  if (a.device !== undefined && (typeof a.device !== "string" || a.device === "" || a.device.length > 80 || /[\u0000-\u001f]/.test(a.device))) return refuse("The device is the name of an installed Simulator device, for example iPhone 17.");
  return { path: a.path, ...(a.scheme !== undefined ? { scheme: a.scheme as string } : {}), ...(a.device !== undefined ? { device: a.device as string } : {}) };
}

// ---- the project file --------------------------------------------------------------------------------------------------
export interface CheckedXcode { real: string; project: string; kind: "project" | "workspace" }
/** Resolve `file` against the project folder and refuse anything but an .xcodeproj or .xcworkspace folder inside it that is not a protected place and holds no link out. */
export function checkXcodePath(project: string, file: string, protectedHit: (p: string) => string | null): CheckedXcode {
  let projectReal: string;
  try { projectReal = fs.realpathSync.native(project); } catch { return refuse("The project folder is not there."); }
  const lex = path.resolve(project, file);
  let lst: fs.Stats;
  try { lst = fs.lstatSync(lex); } catch { return refuse("That path does not exist."); }
  if (lst.isSymbolicLink()) return refuse("That path is a link; give the real .xcodeproj or .xcworkspace.");
  if (!lst.isDirectory()) return refuse("That is not an .xcodeproj or .xcworkspace folder.");
  let real: string;
  try { real = fs.realpathSync.native(lex); } catch { return refuse("That path does not exist."); }
  if (!insideDir(real, projectReal) || real === projectReal) return refuse("The Xcode project must be inside the project folder.");
  const hit = protectedHit(lex) ?? protectedHit(real);
  if (hit) return refuse(`This place is protected: ${hit}.`);
  const base = path.basename(real);
  const kind = /\.xcodeproj$/i.test(base) ? "project" : /\.xcworkspace$/i.test(base) ? "workspace" : null;
  if (!kind) return refuse("Only an .xcodeproj or an .xcworkspace can be built.");
  if (base.startsWith(".")) return refuse("The Xcode project's name may not start with a dot.");
  // The file Xcode reads first may not be a link (a link there could make Xcode read a file outside the project).
  const inner = path.join(real, kind === "project" ? "project.pbxproj" : "contents.xcworkspacedata");
  let ist: fs.Stats;
  try { ist = fs.lstatSync(inner); } catch { return refuse(`${path.basename(inner)} is missing inside ${base}.`); }
  if (ist.isSymbolicLink() || !ist.isFile()) return refuse(`${path.basename(inner)} must be a plain file, not a link.`);
  return { real, project: projectReal, kind };
}

// ---- the process runner --------------------------------------------------------------------------------------------------
export interface ExecOpts { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; captureBytes: number; signal?: AbortSignal }
export interface ExecResult { code: number | null; signal: string | null; timedOut: boolean; truncated: boolean; /** The END of the output (stdout and stderr together), at most about 2 x logBytes. */ tail: string; /** The whole stdout, only up to maxOut bytes (for the JSON lists). */ out: string }
export type Exec = (cmd: string, args: string[], o: ExecOpts) => Promise<ExecResult>;

/**
 * The real runner: spawn with an argument list (never a shell), in its own process group so a timeout kills the build scripts it started too (a kill of the
 * group, never by name). Keeps only the end of the output and at most `captureBytes` of it counted.
 */
export const spawnExec: Exec = (cmd, args, o) => new Promise((resolve) => {
  const keep = APPLE_LIMITS.logBytes * 2;
  let tail = "";
  let out = "";
  let counted = 0;
  let truncated = false;
  let timedOut = false;
  let done = false;
  let child: ReturnType<typeof spawn>;
  try { child = spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: ["ignore", "pipe", "pipe"], detached: true }); } catch { resolve({ code: null, signal: null, timedOut: false, truncated: false, tail: "could not start", out: "" }); return; }
  const killGroup = (sig: NodeJS.Signals) => { try { if (child.pid) process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* gone */ } } };
  const finish = (code: number | null, signal: string | null) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
    resolve({ code, signal, timedOut, truncated, tail, out });
  };
  const stop = () => { killGroup("SIGTERM"); setTimeout(() => killGroup("SIGKILL"), 3000).unref(); };
  const timer = setTimeout(() => { timedOut = true; stop(); }, o.timeoutMs);
  const onAbort = () => stop();
  if (o.signal) { if (o.signal.aborted) stop(); else o.signal.addEventListener("abort", onAbort, { once: true }); }
  const take = (b: Buffer, isOut: boolean) => {
    counted += b.length;
    if (counted > o.captureBytes) { if (!truncated) { truncated = true; stop(); } return; }
    const s = b.toString("utf8");
    tail = (tail + s).slice(-keep);
    if (isOut && out.length < 1024 * 1024) out += s;
  };
  child.stdout?.on("data", (b: Buffer) => take(b, true));
  child.stderr?.on("data", (b: Buffer) => take(b, false));
  child.on("error", () => finish(null, null));
  // 'close' (not 'exit'): all output has been read. A build script that keeps a pipe open is cut by the timer.
  child.on("close", (code, signal) => finish(code, signal));
});

/**
 * The environment the build gets: a short list only. The person's tokens, API keys and agent variables are NOT handed on (a build script would read them).
 * This trims what leaks by accident; it is not a sandbox.
 */
export function appleEnv(env: NodeJS.ProcessEnv | undefined, tmp?: string): NodeJS.ProcessEnv {
  const src = env ?? process.env;
  const keep = ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "SHELL", "DEVELOPER_DIR", "__CF_USER_TEXT_ENCODING"];
  const out: NodeJS.ProcessEnv = {};
  for (const k of keep) if (typeof src[k] === "string") out[k] = src[k];
  out.PATH = "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin";
  if (tmp) out.TMPDIR = tmp; else if (typeof src.TMPDIR === "string") out.TMPDIR = src.TMPDIR;
  return out;
}

// ---- the arguments (built here, from checked values only) ---------------------------------------------------------------------
/**
 * The xcodebuild arguments. Every value comes from a check above: `file` is the REAL path of the checked project, `scheme` is one xcodebuild listed, `udid` is one
 * simctl listed, `derived` is the bridge's own folder. Nothing the agent typed is passed through as an argument, and nothing here can name an archive, an export,
 * a device or a signing identity. The signing settings are set on the command line, which beats whatever the project file says.
 */
export function buildArgs(o: { kind: "project" | "workspace"; file: string; scheme: string; udid: string; derived: string }): string[] {
  return [
    o.kind === "project" ? "-project" : "-workspace", o.file,
    "-scheme", o.scheme,
    "-configuration", "Debug",
    "-destination", `platform=iOS Simulator,id=${o.udid}`,
    "-derivedDataPath", o.derived,
    "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO", "CODE_SIGN_IDENTITY=",
    "build",
  ];
}
export function listArgs(o: { kind: "project" | "workspace"; file: string }): string[] {
  return ["-list", "-json", o.kind === "project" ? "-project" : "-workspace", o.file];
}

// ---- choosing the scheme and the device ------------------------------------------------------------------------------------------
/** The scheme to build: the asked one if xcodebuild lists it, else the only one, else the one named like the project file; otherwise a refusal that lists them. */
export function pickScheme(listJson: string, asked: string | undefined, fileBase: string): string {
  let j: any;
  try { j = JSON.parse(listJson); } catch { return refuse("xcodebuild could not list the schemes of this project."); }
  const body = j?.project ?? j?.workspace;
  const schemes: string[] = Array.isArray(body?.schemes) ? body.schemes.filter((s: unknown): s is string => typeof s === "string") : [];
  if (schemes.length === 0) return refuse("This project has no scheme to build (is it shared? Xcode lists only shared schemes and the project's own targets).");
  if (asked !== undefined) {
    const hit = schemes.find((s) => s === asked);
    return hit ?? refuse(`There is no scheme named ${asked}. Schemes: ${schemes.slice(0, 20).join(", ")}.`);
  }
  if (schemes.length === 1) return schemes[0]!;
  const stem = fileBase.replace(/\.[^.]*$/, "");
  return schemes.find((s) => s === stem) ?? refuse(`There is more than one scheme; name one. Schemes: ${schemes.slice(0, 20).join(", ")}.`);
}

export interface SimDevice { udid: string; name: string; state: string; runtime: string }
/** The available iOS devices from `simctl list devices available -j`, newest runtime first. */
export function parseDevices(json: string): SimDevice[] {
  let j: any;
  try { j = JSON.parse(json); } catch { return []; }
  const out: SimDevice[] = [];
  const runtimes = Object.keys(j?.devices ?? {}).filter((r) => /SimRuntime\.iOS-/i.test(r));
  const ver = (r: string) => (r.match(/iOS-([\d-]+)/)?.[1] ?? "0").split("-").map(Number);
  runtimes.sort((a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] ?? 0) - (x[i] ?? 0); if (d) return d; } return 0; });
  for (const r of runtimes) for (const d of j.devices[r] ?? []) {
    if (d && typeof d.udid === "string" && /^[0-9A-F-]{36}$/i.test(d.udid) && typeof d.name === "string" && d.isAvailable !== false) out.push({ udid: d.udid, name: d.name, state: String(d.state ?? ""), runtime: r });
  }
  return out;
}
/** The device to use: the one of that name (newest runtime), or the default: an already started iPhone, else the first iPhone, of the newest runtime. */
export function pickDevice(devices: SimDevice[], asked: string | undefined): SimDevice {
  if (asked !== undefined) return devices.find((d) => d.name === asked) ?? refuse(`No installed Simulator device is named ${asked}. Installed: ${[...new Set(devices.map((d) => d.name))].slice(0, 20).join(", ") || "none"}.`);
  const iphones = devices.filter((d) => /^iPhone/.test(d.name));
  const newest = iphones[0]?.runtime;
  const same = iphones.filter((d) => d.runtime === newest);
  return same.find((d) => d.state === "Booted") ?? same[0] ?? refuse("No iPhone Simulator is installed. Install an iOS Simulator runtime in Xcode (Settings, Components).");
}

// ---- the log we return -------------------------------------------------------------------------------------------------------
/** The end of a build log, as text for the agent: at most logLines lines and logBytes bytes, control characters dropped, the bridge's own folder cut out. */
export function trimLog(text: string, hide: string[], limits: AppleLimits = APPLE_LIMITS): string {
  let t = text;
  for (const h of hide) if (h) t = t.split(h).join("<bridge-folder>");
  t = t.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/[^\x09\x0a\x20-\x7e -￿]/g, "");
  const lines = t.split("\n").slice(-limits.logLines).join("\n");
  return lines.length > limits.logBytes ? lines.slice(-limits.logBytes) : lines;
}

// ---- the screenshot -----------------------------------------------------------------------------------------------------------
const O_NOFOLLOW_ANY = process.platform === "darwin" ? 0x20000000 : 0;
export function isPng(b: Buffer): boolean { return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])); }
/** Save the screenshot as <project>/reports/apple-run[-N].png, never over a file (same rules as the PDF in reports/). Returns the path relative to the project. */
export function saveShot(projectReal: string, bytes: Buffer, writeBlock: (p: string) => string | null, limits: AppleLimits = APPLE_LIMITS): string {
  const dir = path.join(projectReal, "reports");
  try { fs.mkdirSync(dir, { mode: 0o755 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") return refuse("The reports folder could not be made."); }
  let real: string;
  try { real = fs.realpathSync.native(dir); } catch { return refuse("The reports folder could not be read."); }
  if (!insideDir(real, projectReal) || real === projectReal) return refuse("The reports folder must be inside the project folder.");
  if (!fs.statSync(real).isDirectory()) return refuse("reports is not a folder.");
  const why = writeBlock(real) ?? writeBlock(path.join(real, "apple-run.png"));
  if (why) return refuse(why);
  for (let i = 1; i <= limits.suffixMax; i++) {
    const file = path.join(real, i === 1 ? "apple-run.png" : `apple-run-${i}.png`);
    let fd: number;
    try {
      fd = O_NOFOLLOW_ANY ? fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW_ANY, 0o644) : fs.openSync(file, "wx", 0o644);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      return refuse("The screenshot could not be saved in reports/.");
    }
    try { fs.writeSync(fd, bytes); } finally { fs.closeSync(fd); }
    return `reports/${path.basename(file)}`; // always a forward slash: the answer reads the same on every system
  }
  return refuse(`There are already ${limits.suffixMax} screenshots in reports/; remove some.`);
}

// ---- the whole run ---------------------------------------------------------------------------------------------------------------
export interface AppleDeps {
  /** The turn's project folder, and its name (the bridge's project list name: the key of the grant and of the derived-data folder). */
  project: string;
  projectName: string;
  /** A folder the bridge owns and a sandboxed turn can neither read nor write; derived data lives in <ownRoot>/<projectName>/. */
  ownRoot: string;
  protectedHit: (p: string) => string | null;
  writeBlock: (p: string) => string | null;
  /** Is the once-per-project grant there NOW (read from the grant book, which checks it again)? */
  hasGrant: () => boolean;
  /** Make the one pending request for the person's card. */
  requestGrant: () => void;
  /** Project names with a run going: one at a time per project. The caller keeps the set for the life of the bridge. */
  busy: Set<string>;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  exec?: Exec;
  limits?: Partial<AppleLimits>;
  signal?: AbortSignal;
  log?: (line: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}
export interface AppleAnswer { text: string; isError: boolean; image?: { data: string; mimeType: "image/png" } }

export const WAITING_TEXT = "Waiting for the person. This project has not yet been allowed to build and run Apple apps on this Mac. The app now shows the person one card; they decide there. Stop this turn now and say that you are waiting; the next turn can call this tool once they have said yes.";

export async function runAppleApp(input: unknown, d: AppleDeps): Promise<AppleAnswer> {
  const limits: AppleLimits = { ...APPLE_LIMITS, ...d.limits };
  const now = d.now ?? Date.now;
  const exec = d.exec ?? spawnExec;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const t0 = now();
  const platform = d.platform ?? process.platform;
  let busyKey = "";
  let derivedRoot = "";
  let ownUdid = "";
  let weBooted = false;
  const env = appleEnv(d.env);
  const run = (cmd: string, args: string[], cwd: string, timeoutMs: number) => exec(cmd, args, { cwd, env, timeoutMs, captureBytes: limits.captureBytes, ...(d.signal ? { signal: d.signal } : {}) });
  try {
    if (platform !== "darwin") return refuse("Apple apps can be built only on a Mac with Xcode.");
    const a = checkInput(input);
    if (!PROJECT_NAME_RE.test(d.projectName)) return refuse("This project has no usable name.");
    const x = checkXcodePath(d.project, a.path, d.protectedHit);
    // The grant comes BEFORE any process: not even `xcodebuild -list` (which reads the project and may fetch packages) runs without the person's yes.
    if (!d.hasGrant()) {
      d.requestGrant();
      d.log?.(`run_apple_app: project=${d.projectName} waiting-for-grant`);
      return { text: WAITING_TEXT, isError: false };
    }
    if (d.busy.has(d.projectName)) return refuse("A build is already running in this project. Wait for it.");
    d.busy.add(d.projectName);
    busyKey = d.projectName;
    derivedRoot = path.join(d.ownRoot, d.projectName);
    fs.mkdirSync(derivedRoot, { recursive: true, mode: 0o700 });
    const derived = path.join(derivedRoot, "derived");

    // 1. the scheme (from xcodebuild's own list)
    const listed = await run("/usr/bin/xcodebuild", listArgs({ kind: x.kind, file: x.real }), x.project, limits.stepMs);
    if (listed.timedOut) return refuse(`Listing the schemes took longer than ${Math.round(limits.stepMs / 1000)} seconds.`);
    const scheme = pickScheme(listed.out, a.scheme, path.basename(x.real));
    // 2. the device (from simctl's own list)
    const devs = await run("/usr/bin/xcrun", ["simctl", "list", "devices", "available", "-j"], x.project, limits.stepMs);
    const dev = pickDevice(parseDevices(devs.out), a.device);
    ownUdid = dev.udid;
    // 3. the build
    const built = await run("/usr/bin/xcodebuild", buildArgs({ kind: x.kind, file: x.real, scheme, udid: dev.udid, derived }), x.project, limits.buildMs);
    const tail = trimLog(built.tail, [derivedRoot, d.ownRoot]);
    if (built.timedOut) return { text: JSON.stringify({ status: "build-timeout", seconds: Math.round(limits.buildMs / 1000), buildLogEnd: tail }), isError: true };
    if (built.truncated) return { text: JSON.stringify({ status: "build-output-cap", buildLogEnd: tail }), isError: true };
    if (built.code !== 0) return { text: JSON.stringify({ status: "build-failed", exit: built.code, signal: built.signal, scheme, device: dev.name, buildLogEnd: tail }), isError: true };
    // 4. the app
    const app = findApp(path.join(derived, "Build", "Products", "Debug-iphonesimulator"), scheme);
    if (!app) return { text: JSON.stringify({ status: "no-app", exit: 0, scheme, buildLogEnd: tail }), isError: true };
    const pl = await run("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", path.join(app, "Info.plist")], x.project, limits.stepMs);
    const bundleId = pl.out.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/.test(bundleId)) return { text: JSON.stringify({ status: "no-bundle-id", buildLogEnd: tail }), isError: true };
    // 5. start the Simulator device, install, launch, wait a moment, screenshot
    if (dev.state !== "Booted") {
      weBooted = true;
      await run("/usr/bin/xcrun", ["simctl", "boot", dev.udid], x.project, limits.stepMs);
      const bs = await run("/usr/bin/xcrun", ["simctl", "bootstatus", dev.udid], x.project, limits.bootMs);
      if (bs.timedOut) return { text: JSON.stringify({ status: "boot-timeout", seconds: Math.round(limits.bootMs / 1000), device: dev.name, note: "The Simulator device is still starting (a device used for the first time takes several minutes). Try again in a few minutes.", buildLogEnd: tail }), isError: true };
    }
    const inst = await run("/usr/bin/xcrun", ["simctl", "install", dev.udid, app], x.project, limits.stepMs);
    if (inst.code !== 0) return { text: JSON.stringify({ status: "install-failed", exit: inst.code, device: dev.name, detail: trimLog(inst.tail, [derivedRoot]) }), isError: true };
    const launch = await run("/usr/bin/xcrun", ["simctl", "launch", dev.udid, bundleId], x.project, limits.stepMs);
    const launched = launch.code === 0;
    if (!launched) return { text: JSON.stringify({ status: "launch-failed", exit: launch.code, bundleId, device: dev.name, detail: trimLog(launch.tail, [derivedRoot]) }), isError: true };
    await sleep(limits.settleMs);
    const shotFile = path.join(derivedRoot, "shot.png");
    try { fs.rmSync(shotFile, { force: true }); } catch { /* none */ }
    // The screenshot tool can keep running after it has written the file; its timeout ends it, and a good file is used all the same.
    await run("/usr/bin/xcrun", ["simctl", "io", dev.udid, "screenshot", "--type=png", shotFile], x.project, limits.stepMs);
    let png: Buffer | null = null;
    try { const st = fs.lstatSync(shotFile); if (st.isFile() && st.size <= limits.shotBytes) { const b = fs.readFileSync(shotFile); if (isPng(b)) png = b; } } catch { /* none */ }
    await run("/usr/bin/xcrun", ["simctl", "terminate", dev.udid, bundleId], x.project, limits.stepMs);
    let saved: string | null = null;
    if (png) saved = saveShot(x.project, png, d.writeBlock, limits);
    d.log?.(`run_apple_app: project=${d.projectName} ok device=${dev.name} shot=${png ? png.length : 0} ms=${now() - t0}`);
    const text = JSON.stringify({ status: "ok", exit: 0, scheme, device: dev.name, bundleId, launched: true, screenshot: saved, screenshotShown: png !== null, buildLogEnd: tail });
    return { text, isError: false, ...(png ? { image: { data: png.toString("base64"), mimeType: "image/png" as const } } : {}) };
  } catch (e) {
    if (e instanceof AppleRefusal) return { text: e.message, isError: true };
    d.log?.(`run_apple_app: project=${d.projectName} failed ms=${now() - t0}`);
    return { text: "The app could not be built and run.", isError: true };
  } finally {
    // A device this run started is shut down; one that was already running is left alone.
    if (weBooted && ownUdid) { try { await exec("/usr/bin/xcrun", ["simctl", "shutdown", ownUdid], { cwd: d.project, env, timeoutMs: limits.stepMs, captureBytes: limits.captureBytes }); } catch { /* it ends with the bridge */ } }
    if (busyKey) d.busy.delete(busyKey);
  }
}

/** The one .app the build made: a plain folder directly inside Debug-iphonesimulator, named like the scheme if there are several. */
export function findApp(dir: string, scheme: string): string | null {
  let names: string[];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith(".app")); } catch { return null; }
  const ok = names.filter((n) => { try { const s = fs.lstatSync(path.join(dir, n)); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } });
  const pick = ok.length === 1 ? ok[0] : ok.find((n) => n === `${scheme}.app`);
  return pick ? path.join(dir, pick) : null;
}
