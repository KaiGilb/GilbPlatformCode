/**
 * The in-process push (Step.WinInProcessPush, PR4): what pushOnce does on Windows instead of `git push`. The bridge itself reads the remote's refs (GET info/refs), has git make the pack
 * (`pack-objects`), and sends it (POST git-receive-pack), with the Authorization header set in Node. git never gets the token: it is in no environment value, no argument, no file.
 * Same contract as the git path: fast-forward only (a branch that is not one is skipped, so main falls back to gilb/sync-<date>), no force, one ref, one commit; the whole-run limit
 * (deadlineAt, minStartMs); the classes auth, link-broken, network, rate-limited, too-large, rejected, unknown.
 */
import { WinPushFail } from "./fail.js";
import { getAdvertisement, postReceivePack } from "./http.js";
import type { HttpCtx } from "./http.js";
import { spoolPack } from "./pack.js";
import { encodeUpdateCommand, parseReportStatus, parseSideBand, WinPushWireError, ZERO_SHA } from "./wire.js";
import type { Advertisement } from "./wire.js";
import type { ChildProcess, spawn } from "node:child_process";

/** One git the push asks for (the bridge's PushGitCall, as far as this module needs it). */
export interface WinPushGitCall {
  bin: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  timeoutMs: number;
  children?: Set<ChildProcess> | undefined;
}
/** What a git ended with (the bridge's PushGitEnd). */
export interface WinPushGitEnd {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  error?: string | undefined;
}
/** The clock and timer of the time limits; a test passes its own (a fake clock) so no real time is waited for. */
export interface WinPushClock {
  now: () => number;
  /** Calls `fn` after `ms`; the returned function cancels it. */
  setTimer: (fn: () => void, ms: number) => () => void;
}
/** TEST-ONLY settings: a fake clock, a small pack cap, a spy on spawn. The bridge's own calls never pass them. */
export interface WinPushTest {
  clock?: WinPushClock | undefined;
  maxPackBytes?: number | undefined;
  spawnFn?: typeof spawn | undefined;
}
/** Everything one in-process push needs, passed in (the module reads no environment and no file of its own). */
export interface WinPushInput {
  /** From pushRemoteUrl (https), or the test's loopback http URL. */
  url: string;
  token: string;
  sha: string;
  /** In order: main, then the day's sync branches. */
  branches: readonly string[];
  git: { bin: string; args: readonly string[]; env: NodeJS.ProcessEnv; cwd: string; children?: Set<ChildProcess> | undefined; tmpRoot: string };
  /** The bridge's git runner (runPushGit, or a test's): used for the two small checks (is the remote tip here, is it an ancestor). */
  run: (c: WinPushGitCall) => Promise<WinPushGitEnd>;
  perGitMs: number;
  deadlineAt?: number | undefined;
  minStartMs: number;
  proxy?: Readonly<Record<string, string>> | undefined;
  /** The bridge's own classifier for git's too-large words (classifyPush), as a yes or no: no second classifier is written here. */
  isTooLarge: (text: string) => boolean;
  agent: string;
  test?: WinPushTest | undefined;
}
/** The end of one in-process push, as the bridge's PushResult needs it. */
export type WinPushResult =
  | { pushed: true; branch: string; tries: number }
  | { pushed: false; code: WinPushFail["code"]; retry: boolean; detail: string; tries: number; deadline?: true | undefined };

const DEADLINE_TEXT = "The push ran out of its time and was stopped; it is tried again later.";
const REAL_CLOCK: WinPushClock = { now: () => Date.now(), setTimer: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } };

/**
 * True when the in-process push takes this push: Windows, and an https remote (or the test's loopback http one). A file: remote has no token, so it stays on `git push`.
 *
 * @param {NodeJS.Platform} platform - The platform of the push (a parameter, so a test does not patch process.platform)
 * @param {string} url - The push URL
 * @returns {boolean} Whether runWinPush does this push
 */
export function winPushApplies(platform: NodeJS.Platform, url: string): boolean {
  return platform === "win32" && /^(?:https:\/\/|http:\/\/127\.0\.0\.1[:/])/.test(url);
}

/** Runs one small git check through the bridge's runner; throws unknown when it could not run. Gives the exit code. */
async function gitCode(i: WinPushInput, args: string[], ms: number): Promise<number> {
  const r = await i.run({ bin: i.git.bin, args: [...i.git.args, ...args], env: i.git.env, cwd: i.git.cwd, timeoutMs: ms, children: i.git.children });
  if (r.timedOut || r.error !== undefined || r.code === null) throw new WinPushFail("unknown", false, "git could not check the remote's last commit.");
  return r.code;
}

/** True when the remote tip `old` is in the local repo and is an ancestor of the commit. Not here: no (the branch is not a fast-forward). Exit codes other than 0 and 1 are unknown. */
async function isFastForward(i: WinPushInput, old: string, ms: number): Promise<boolean> {
  const known = await gitCode(i, ["rev-parse", "--verify", "--quiet", `${old}^{commit}`], ms);
  if (known === 1) return false;
  if (known !== 0) throw new WinPushFail("unknown", false, `git could not look up the remote's last commit (exit ${known}).`);
  const anc = await gitCode(i, ["merge-base", "--is-ancestor", old, i.sha], ms);
  if (anc !== 0 && anc !== 1) throw new WinPushFail("unknown", false, `git could not compare the remote's last commit (exit ${anc}).`);
  return anc === 0;
}

/** Reads the server's answer for `ref`: nothing on ok, else the failure it describes (too-large when the bridge's classifier says so, else rejected with the server's reason). */
function verdict(i: WinPushInput, ref: string, answer: Buffer): void {
  const side = parseSideBand(answer);
  const said = (reason: string) => `${reason}\n${side.progress}\n${side.fatal ?? ""}`;
  if (side.fatal !== undefined) throw new WinPushFail(i.isTooLarge(said("")) ? "too-large" : "unknown", false, `The server stopped the push: ${side.fatal.trim()}`);
  const report = parseReportStatus(side.data);
  if (report.unpack !== "ok") throw new WinPushFail(i.isTooLarge(said(report.unpack)) ? "too-large" : "rejected", false, `The server could not unpack the push: ${report.unpack}`);
  const mine = report.refs.find((r) => r.ref === ref);
  if (!mine) throw new WinPushWireError("command-status", `the server did not report ${ref}`);
  if (mine.ok) return;
  const reason = mine.reason ?? "";
  const more = side.progress.split(/\r?\n/).filter((l) => l.trim() !== "").slice(0, 3).join(" / ");
  throw new WinPushFail(i.isTooLarge(said(reason)) ? "too-large" : "rejected", false, `The server refused ${ref}: ${reason}${more === "" ? "" : ` (${more})`}`);
}

/** One branch: skip (non-ff) or push it. Throws a WinPushFail or WinPushWireError for any failure. */
async function pushBranch(i: WinPushInput, ctx: HttpCtx, adv: Advertisement, branch: string, ms: number): Promise<"pushed" | "non-ff"> {
  const ref = `refs/heads/${branch}`;
  const old = adv.refs.get(ref);
  // The remote already holds this commit on this branch: git says "up to date" and exits 0.
  if (old === i.sha) return "pushed";
  // A branch that is not on the remote is new (old = 40 zeros): no fast-forward check, no fallback. One that is must be an ancestor of the commit, and known here.
  if (old !== undefined && !(await isFastForward(i, old, ms))) return "non-ff";
  const pack = await spoolPack({ ...i.git, newSha: i.sha, oldSha: old, thin: old !== undefined, signal: ctx.signal, maxBytes: i.test?.maxPackBytes, spawnFn: i.test?.spawnFn });
  try {
    const head = encodeUpdateCommand({ oldSha: old ?? ZERO_SHA, newSha: i.sha, ref, agent: i.agent });
    verdict(i, ref, await postReceivePack(ctx, { head, file: { path: pack.path, size: pack.size } }));
  } finally {
    await pack.dispose();
  }
  return "pushed";
}

/**
 * Pushes `sha` to the first branch of `branches` it can reach by fast-forward, the way the git path does. Never throws: every failure is a result.
 * Each branch gets its own time window of at most perGitMs and what is left of deadlineAt; none is started with less than minStartMs left.
 *
 * @param {WinPushInput} i - The URL, the token, the commit, the branches, the git to run and the limits
 * @returns {Promise<WinPushResult>} pushed on which branch, or the class of the failure
 */
export async function runWinPush(i: WinPushInput): Promise<WinPushResult> {
  const clock = i.test?.clock ?? REAL_CLOCK;
  const authorization = `Basic ${Buffer.from(`x-access-token:${i.token}`, "utf8").toString("base64")}`;
  let tries = 0;
  let bounded = false;
  const failed = (code: WinPushFail["code"], retry: boolean, detail: string, deadline = false): WinPushResult => ({ pushed: false, code, retry, detail, tries, ...(deadline ? { deadline: true as const } : {}) });
  let adv: Advertisement | undefined;
  try {
    for (const branch of i.branches) {
      // --- The whole-run limit: this branch gets what is left of it, and is not started for less than the minimum ---
      const left = i.deadlineAt === undefined ? Infinity : i.deadlineAt - clock.now();
      if (left < i.minStartMs) return failed("network", true, DEADLINE_TEXT, true);
      const ms = Math.min(i.perGitMs, left);
      bounded = ms < i.perGitMs;
      tries++;
      const ac = new AbortController();
      const cancel = clock.setTimer(() => ac.abort(), ms);
      try {
        const ctx: HttpCtx = { baseUrl: i.url, authorization, signal: ac.signal, proxy: i.proxy };
        adv ??= await getAdvertisement(ctx);
        if ((await pushBranch(i, ctx, adv, branch, ms)) === "pushed") return { pushed: true, branch, tries };
      } finally {
        cancel();
      }
    }
    return failed("unknown", false, "main and every gilb/sync branch of today hold other history on GitHub, so nothing was pushed.");
  } catch (e) {
    // A step stopped by its window: by the whole-run limit when the window was cut short by it, else the usual per-push limit.
    if (e instanceof WinPushFail && e.stopped) return bounded ? failed("network", true, DEADLINE_TEXT, true) : failed("network", true, "The push took too long and was stopped.");
    if (e instanceof WinPushFail) return failed(e.code, e.retry, e.message);
    if (e instanceof WinPushWireError) return failed("unknown", false, e.message);
    return failed("unknown", false, `The push failed: ${e instanceof Error ? e.message : "an error"}`);
  }
}
