/**
 * The pack of the in-process push (Step.WinInProcessPush, PR3): `git pack-objects --stdout --revs` run by the bridge, its output written to a file in a fresh private folder.
 * WHY a file and not memory: the size is then known before any network write (a Content-Length, and a refusal over the cap that sends nothing), and a pack-objects that fails
 * halfway never leaves a half-sent request. The file holds only what goes to the server (never the token); the folder is removed in every case.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { pipeline, Transform } from "node:stream";
import { WinPushFail } from "./fail.js";
import { revsInput } from "./wire.js";
import type { ChildProcess } from "node:child_process";

/** The most a pack may weigh before the push is refused without sending: 2 GiB. ASSUMPTION (from memory of GitHub's limit): the server's answer is the truth, and its refusal is mapped too. */
export const PUSH_MAX_PACK_BYTES = 2147483648;
/** What is kept of pack-objects's stderr. */
const STDERR_MAX = 8 * 1024;

/** What the caller gives to make one pack. */
export interface PackOptions {
  /** The git program and the hardened arguments before the subcommand (`-c` pairs); the same as the save's. */
  bin: string;
  args: readonly string[];
  /** The child's whole environment (pushChildEnv): it holds no token. */
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** The commit to push, and the remote tip to leave out (undefined for a new branch). Both are checked as 40 lowercase hex. */
  newSha: string;
  oldSha?: string | undefined;
  /** `--thin`: only when the remote tip is known in the local repo. */
  thin: boolean;
  /** The folder the private spool folder is made in. */
  tmpRoot: string;
  signal: AbortSignal;
  /** The cap (default PUSH_MAX_PACK_BYTES); a test passes a small one. */
  maxBytes?: number | undefined;
  /** TEST-ONLY: stands in for node's spawn, so a test sees every call. */
  spawnFn?: typeof spawn | undefined;
  /** Every child is added while it runs (the bridge's close() ends them). */
  children?: Set<ChildProcess> | undefined;
}
/** A finished pack: the file, its size, and the call that removes it (and its folder). */
export interface PackFile {
  path: string;
  size: number;
  dispose: () => Promise<void>;
}

/**
 * Runs pack-objects and spools its stdout to `<tmpRoot>/spool-XXXX/pack` (folder from fs.mkdtemp, file mode 0600; Windows ignores the mode).
 * Counts the bytes while writing: over the cap the child is killed and the push is too-large. Throws a WinPushFail (too-large, a git that failed or could not start, stopped by the signal)
 * after removing the folder; a WinPushWireError for an id that is not 40 lowercase hex, before any process is started.
 *
 * @param {PackOptions} o - The git, the commits, the cap and the signal
 * @returns {Promise<PackFile>} The pack on disk; the caller calls dispose() in a `finally`
 */
export async function spoolPack(o: PackOptions): Promise<PackFile> {
  // --- Validate the ids before anything starts: the text is what git's stdin gets ---
  const input = revsInput(o.newSha, o.oldSha);
  const max = o.maxBytes ?? PUSH_MAX_PACK_BYTES;
  const dir = await fs.promises.mkdtemp(path.join(o.tmpRoot, "spool-"));
  const file = path.join(dir, "pack");
  const dispose = () => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  try {
    const size = await new Promise<number>((resolve, reject) => runPack(o, input, file, max, resolve, reject));
    return { path: file, size, dispose };
  } catch (e) {
    await dispose().catch(() => undefined);
    throw e;
  }
}

/** Starts pack-objects and settles once: the pack's size when git exits 0 and the file is closed, else the failure. */
function runPack(o: PackOptions, input: string, file: string, max: number, resolve: (size: number) => void, reject: (e: WinPushFail) => void): void {
  // An aborted signal starts nothing.
  if (o.signal.aborted) return reject(new WinPushFail("network", true, "The push was stopped.", true));
  const argv = [...o.args, "pack-objects", "--stdout", "--revs", "-q", ...(o.thin ? ["--thin"] : [])];
  // Never a shell: the program and an args array. windowsHide: no console window on a person's screen.
  const child = (o.spawnFn ?? spawn)(o.bin, argv, { cwd: o.cwd, env: o.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  o.children?.add(child);
  let size = 0;
  let over = false;
  let code: number | null | undefined;
  let written = false;
  let err = "";
  let settled = false;
  const settle = (f: () => void) => {
    if (settled) return;
    settled = true;
    o.signal.removeEventListener("abort", onAbort);
    o.children?.delete(child);
    f();
  };
  const check = () => {
    if (code === undefined || !written) return;
    if (code === 0) return settle(() => resolve(size));
    settle(() => reject(new WinPushFail("unknown", false, `git pack-objects ended with ${code === null ? "a signal" : `exit ${code}`}: ${err.trim().slice(0, 300)}`)));
  };
  const stop = (e: WinPushFail) => {
    child.kill();
    settle(() => reject(e));
  };
  const onAbort = () => stop(new WinPushFail("network", true, "The push was stopped.", true));
  o.signal.addEventListener("abort", onAbort, { once: true });
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > max) {
        over = true;
        return cb(new Error("over the cap"));
      }
      cb(null, chunk);
    },
  });
  // `wx`: the file is new; mode 0600: only this user reads it.
  pipeline(child.stdout!, counter, fs.createWriteStream(file, { flags: "wx", mode: 0o600 }), (e) => {
    if (over) return stop(new WinPushFail("too-large", false, `The pack is larger than ${max} bytes, so nothing was sent.`));
    if (e) return stop(new WinPushFail("unknown", false, "The pack could not be written to disk."));
    written = true;
    check();
  });
  child.stderr!.on("data", (c: Buffer) => {
    if (err.length < STDERR_MAX) err += c.toString("utf8").slice(0, STDERR_MAX - err.length);
  });
  // dropped on purpose: git may end without reading all of its input; its exit code says what happened
  child.stdin!.on("error", () => undefined);
  child.stdin!.end(input);
  child.once("error", (e: NodeJS.ErrnoException) => stop(new WinPushFail("unknown", false, `git could not be started (${e.code ?? "error"}).`)));
  child.once("close", (c) => {
    code = c;
    check();
  });
}
