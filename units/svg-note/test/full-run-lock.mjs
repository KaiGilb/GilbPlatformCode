// One FULL vitest run at a time on this computer (several agent sessions share it).
// No dependency beyond node and the vitest that loads it: copy it unchanged and wire it with
//   test: { globalSetup: ["./test/full-run-lock.mjs"] }
//
// A full run takes the lock before the first test and frees it at the end. A run with a file or folder filter, -t,
// --changed, `related`, --dir or watch mode takes none. No lock when CI is set or FULL_TEST_LOCK=off.
// FULL_TEST_LOCK_WAIT_MIN limits the wait (default: none). FULL_TEST_LOCK_DIR and FULL_TEST_LOCK_POLL_MS are for tests.
//
// The lock is the folder <locks>/full-test-run. It is HELD while it has an owner.json, which is hard-linked into place
// in one step, so exactly one process can create it and nobody reads it half written. An empty folder is free.
// A stale lock is renamed to a name made from ITS OWN token and kept there: a late waiter that still believes the old
// owner holds the lock then tries to rename the NEW lock onto a non-empty folder, which fails.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const NAME = "full-test-run";
const TAG = "[full-test-run lock]";
const say = (line) => process.stderr.write(`${TAG} ${line}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function run(command, args) {
  try {
    const env = { ...process.env, LC_ALL: "C", TZ: "UTC" }; // the same text for every reader
    return execFileSync(command, args, { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim() || null;
  } catch {
    return null;
  }
}

const startTimeOf = (pid) => run("ps", ["-o", "lstart=", "-p", String(pid)]);

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function isStale(holder) {
  if (!Number.isInteger(holder.pid) || holder.pid <= 0 || !isAlive(holder.pid)) return true;
  const now = startTimeOf(holder.pid);
  return now !== null && Boolean(holder.processStart) && now !== holder.processStart; // the pid was reused
}

/** True when `pid` started this process (a test of the holder that starts vitest must not wait for its own parent). */
function isAncestor(pid) {
  let current = process.ppid;
  for (let depth = 0; depth < 30 && current > 1; depth += 1) {
    if (current === pid) return true;
    current = Number(run("ps", ["-o", "ppid=", "-p", String(current)]));
  }
  return false;
}

/** The holder, `null` when the lock is free, or a stale placeholder when owner.json is damaged. */
function readHolder(ownerFile) {
  try {
    const text = readFileSync(ownerFile, "utf8");
    try {
      const holder = JSON.parse(text);
      if (holder && holder.token) return holder;
    } catch {
      // damaged: handled below
    }
    const { ino, mtimeMs } = statSync(ownerFile);
    return { pid: 0, token: `damaged-${ino}-${Math.trunc(mtimeMs)}` };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Moves a stale lock out of the way. Only one caller can succeed for one stale owner. */
function retire(lock, token) {
  const tombstone = `${lock}.stale-${token}`;
  try {
    renameSync(lock, tombstone);
  } catch (error) {
    if (["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) return false;
    throw error;
  }
  try {
    utimesSync(tombstone, new Date(), new Date());
    for (const name of readdirSync(dirname(lock))) {
      const path = join(dirname(lock), name);
      if (name.startsWith(`${NAME}.stale-`) && Date.now() - statSync(path).mtimeMs > 86_400_000) rmSync(path, { recursive: true, force: true });
    }
  } catch {
    // tidying only
  }
  return true;
}

function releaser(lock, token) {
  const ownerFile = join(lock, "owner.json");
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    process.removeListener("exit", release);
    try {
      if (readHolder(ownerFile)?.token !== token) return;
      unlinkSync(ownerFile);
      rmdirSync(lock); // fails, rightly, if the next holder is already in
    } catch {
      // what is left is a stale or an empty lock; neither blocks
    }
  };
  process.on("exit", release);
  return release;
}

async function takeLock(repo) {
  const locks = process.env.FULL_TEST_LOCK_DIR || join(homedir(), "Developer", ".locks");
  const lock = join(locks, NAME);
  const ownerFile = join(lock, "owner.json");
  const pollMs = Number(process.env.FULL_TEST_LOCK_POLL_MS) || 5000;
  const limitMin = Number(process.env.FULL_TEST_LOCK_WAIT_MIN);
  const started = Date.now();
  const token = randomUUID();
  const draft = join(locks, `.${NAME}.${token}.tmp`);
  const me = {
    pid: process.pid,
    processStart: startTimeOf(process.pid),
    repo,
    branch: run("git", ["-C", repo, "rev-parse", "--abbrev-ref", "HEAD"]) ?? "unknown",
    takenAt: null,
    token,
  };
  let lastSaid = 0;

  mkdirSync(locks, { recursive: true });
  let races = 0;
  for (;;) {
    try {
      try {
        mkdirSync(lock);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      me.takenAt = new Date().toISOString();
      try {
        writeFileSync(draft, `${JSON.stringify(me, null, 2)}\n`);
        linkSync(draft, ownerFile);
        if (lastSaid) say("it is free now; this run has it.");
        return releaser(lock, token);
      } catch (error) {
        if (error.code !== "EEXIST" && error.code !== "ENOENT") throw error;
      } finally {
        rmSync(draft, { force: true }); // never left behind by a run that is stopped while it waits
      }

      const holder = readHolder(ownerFile);
      const stale = holder !== null && isStale(holder);
      if (stale && retire(lock, holder.token)) continue;
      const held = holder !== null && !stale;
      if (held) {
        if (isAncestor(holder.pid)) return () => {};
        const who = `${holder.repo} (branch ${holder.branch}, pid ${holder.pid}) since ${holder.takenAt}`;
        if (limitMin > 0 && Date.now() - started >= limitMin * 60_000) {
          const error = new Error(`${TAG} gave up after FULL_TEST_LOCK_WAIT_MIN=${limitMin}: still held by ${who}. No test was run.`);
          error.name = "FullRunLockTimeout";
          throw error;
        }
        if (!lastSaid || Date.now() - lastSaid >= 60_000) {
          say(`waiting: a full test run is held by ${who}.`);
          lastSaid = Date.now();
        }
      }
      const left = limitMin > 0 ? started + limitMin * 60_000 - Date.now() : Infinity;
      await sleep(held ? Math.max(20, Math.min(pollMs, left)) : 20);
      races = 0;
    } catch (error) {
      // macOS answers EINVAL, not ENOENT, when the lock folder is removed or renamed in the middle of a call.
      if (error.code !== "EINVAL" || (races += 1) > 100) throw error;
      await sleep(20);
    }
  }
}

/** Takes the machine-wide lock for `repo` and returns the function that frees it. */
export async function acquireFullRunLock(repo) {
  if (process.env.CI || process.env.FULL_TEST_LOCK === "off") return () => {};
  try {
    return await takeLock(repo);
  } catch (error) {
    if (error.name === "FullRunLockTimeout") throw error;
    say(`warning: running WITHOUT the lock (${error.message}).`);
    return () => {};
  }
}

/** True only for the vitest command line running every test file and every test. */
export async function isFullRun(config, argv = process.argv) {
  if (config.watch || config.testNamePattern || config.changed || config.related || config.dir) return false;
  // Started from code (an editor plug-in, a script calling startVitest): the filter cannot be seen.
  if (!/^vitest(\.mjs|\.js)?$/.test(basename(argv[1] ?? ""))) return false;
  if (["list", "bench", "init"].includes(argv[2])) return false;
  try {
    const { parseCLI } = await import("vitest/node"); // vitest's own reading of the command line
    return parseCLI(["vitest", ...argv.slice(2)]).filter.length === 0;
  } catch (error) {
    say(`warning: could not read the command line (${error.message}); treating this as a full run.`);
    return true;
  }
}

export default async function fullRunLock({ config }) {
  if (!(await isFullRun(config))) return undefined;
  return acquireFullRunLock(config.root);
}
