#!/usr/bin/env node
/**
 * A MEASUREMENT, printed, never gating: how long the first `git add --all -- .` of 1 000 files takes with and without `-c core.fsyncMethod=batch`, on the
 * Windows runner of CI, with the real git and the same hardening and quarantine settings the bridge's save uses. Run by npm's `pretest`, so its lines are
 * in the log of the `npm test` step before vitest starts; prefix "[first-add]".
 * It does nothing (exit 0 at once) unless this is Windows on CI. FIRST_ADD_FORCE=1 makes it run anywhere (to try it on a developer machine).
 * It never fails the run: every error is caught, printed, and the exit code is 0. It has 60 s in all (LIMIT_MS): each git call gets what is left, and when it runs out it
 * stops with a line; a git that is over its time is ended with its whole tree (taskkill /T /F by absolute path on Windows), so none is left running.
 * Runs, in this order: default, batch, batch, default (the order cancels a warm-up of the disk or of the virus scanner), each in a fresh repo.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const say = (...a) => console.log("[first-add]", ...a);
const FILES = 1000;
const ORDER = ["default", "batch", "batch", "default"];

const LIMIT_MS = 60_000;
const T0 = Date.now();
const left = () => LIMIT_MS - (Date.now() - T0);
/** Ends a process and what it started: on Windows by taskkill /T /F (absolute path; child.kill() would end only the starter and leave the real git), elsewhere child.kill(). */
function endTree(c) {
  if (process.platform === "win32" && c.pid !== undefined) {
    const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
    execFile(path.win32.join(root, "System32", "taskkill.exe"), ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
  } else c.kill();
}

const shouldRun = () => (process.platform === "win32" && Boolean(process.env.CI)) || process.env.FIRST_ADD_FORCE === "1";

/** Same shape as the reliability test's files (100 small js files per folder), 1 000 of them. */
function makeFiles(root) {
  for (let d = 0; d < FILES / 100; d++) {
    fs.mkdirSync(path.join(root, `d${d}`), { recursive: true });
    for (let f = 0; f < 100; f++) fs.writeFileSync(path.join(root, `d${d}`, `f${f}.js`), `export const v = ${d * 100 + f};\n`.repeat(20));
  }
}

const ask = (file, args, opts = {}) =>
  new Promise((resolve) => {
    if (left() <= 0) return resolve({ ok: false, out: "", err: "out of time", expired: true });
    let timedOut = false;
    const c = execFile(file, args, { encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...opts }, (err, out, errText) => {
      clearTimeout(timer);
      resolve({ ok: !err, out: String(out ?? "").trim(), err: String(errText ?? "").trim() || (err ? err.message : ""), ...(timedOut ? { expired: true, err: "out of time" } : {}) });
    });
    // No `timeout` option: on Windows it would end only the starter. The per-call limit is what is left of the 60 s.
    const timer = setTimeout(() => {
      timedOut = true;
      endTree(c);
    }, Math.max(1, left()));
    c.stdin?.end();
  });

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

async function measure(B) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "first-add-")));
  try {
    const real = process.platform === "win32" ? await Promise.race([B.resolveRealGit({ env: process.env, privateDir: base }).catch(() => null), new Promise((r) => setTimeout(() => r(null), Math.max(1, left())))]) : null;
    const git = real?.bin ?? "git";
    say(`git: ${real ? `real git.exe ${real.bin}` : "found by name (no real git.exe was resolved)"}`);
    say(`${(await ask(git, ["--version"])).out}; node ${process.version}; ${os.platform()} ${os.release()}; TEMP ${os.tmpdir()}`);

    const priv = path.join(base, "priv");
    fs.mkdirSync(priv);
    const nul = B.gitEmptyFile(priv, process.platform);
    const hooks = path.join(priv, "no-hooks");
    fs.mkdirSync(hooks);
    const excludes = path.join(priv, "excludes");
    fs.writeFileSync(excludes, [...B.DEFAULT_GITIGNORE].join("\n") + "\n");
    const hard = B.gitHardenedArgs(hooks, excludes, nul);
    const env = B.gitHardenedEnv(process.env, B.GIT_DEFAULT_IDENTITY, nul);

    const times = { default: [], batch: [] };
    for (const [i, mode] of ORDER.entries()) {
      const folder = path.join(base, `repo${i}`);
      fs.mkdirSync(folder);
      const gitDir = path.join(folder, ".git");
      const init = await ask(git, ["init", "-q", folder], { env });
      if (init.expired) {
        say(`stopped: the 60 s are used up (before run ${i + 1})`);
        break;
      }
      if (!init.ok) {
        say(`run ${i + 1} (${mode}): git init failed: ${init.err}`);
        continue;
      }
      makeFiles(folder);
      // The quarantine of a save: git writes its new objects and its index there and only reads the repo's own objects.
      const q = path.join(gitDir, "gilb-bridge-q-measure");
      fs.mkdirSync(q);
      const qEnv = { ...env, GIT_OBJECT_DIRECTORY: q, GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(gitDir, "objects"), GIT_INDEX_FILE: path.join(gitDir, "gilb-bridge-index-measure") };
      const args = [...hard, ...(mode === "batch" ? ["-c", "core.fsyncMethod=batch"] : []), "--git-dir", gitDir, "--work-tree", folder, "add", "--all", "--", "."];
      const t0 = performance.now();
      const r = await ask(git, args, { env: qEnv, cwd: priv });
      const ms = Math.round(performance.now() - t0);
      say(`run ${i + 1} of ${ORDER.length}: mode ${mode}: ${ms} ms${r.ok ? "" : ` (git failed: ${r.err.slice(0, 200)})`}`);
      if (r.expired) {
        say("stopped: the 60 s are used up during this run (its git was ended with its whole tree)");
        break;
      }
      if (r.ok) times[mode].push(ms);
    }
    if (times.default.length > 0 && times.batch.length > 0) {
      const [d, b] = [mean(times.default), mean(times.batch)];
      say(`mean default ${Math.round(d)} ms (${times.default.join(", ")}); mean batch ${Math.round(b)} ms (${times.batch.join(", ")}); batch is ${(((b - d) / d) * 100).toFixed(1)}% against default (negative: faster)`);
    } else say("no mean: a mode has no good run");

    // The values in force for the save's own git (the bridge's environment: no system or global config), and those a plain git on this machine has.
    for (const key of ["core.fsync", "core.fsyncMethod", "core.fsyncObjectFiles"]) {
      if (left() <= 0) {
        say("stopped: the 60 s are used up (before the config values)");
        break;
      }
      const inSave = await ask(git, [...hard, "config", "--get", key], { env, cwd: priv });
      const plain = await ask(git, ["config", "--show-origin", "--get-all", key], { cwd: priv });
      say(`${key}: in the save's environment ${inSave.out === "" ? "(unset: git's own default)" : inSave.out}; plain git here ${plain.out === "" ? "(unset)" : plain.out.replace(/\s+/g, " ")}`);
    }

    if (left() > 0) await volumeInfo();
    else say("stopped: the 60 s are used up (before the file system look)");
  } finally {
    for (let i = 0; i < 5; i++) {
      try {
        fs.rmSync(base, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  }
}

/** The file system of the drive TEMP is on. */
async function volumeInfo() {
  try {
    const drive = /^([A-Za-z]):/.exec(os.tmpdir())?.[1];
    if (!drive) return say(`file system of TEMP: not asked (no drive letter in ${os.tmpdir()})`);
    const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
    const ps = path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const v = await ask(ps, ["-NoProfile", "-NonInteractive", "-Command", `Get-Volume -DriveLetter ${drive} | Format-List FileSystem,DriveType,Size,SizeRemaining | Out-String`]);
    if (v.ok && v.out) return say(`file system of ${drive}: (Get-Volume) ${v.out.replace(/\s+/g, " ")}`);
    const f = await ask(path.win32.join(root, "System32", "fsutil.exe"), ["fsinfo", "volumeinfo", `${drive}:`]);
    say(`file system of ${drive}: (fsutil) ${f.ok ? f.out.replace(/\s+/g, " ").slice(0, 400) : `not available: ${v.err.slice(0, 120)} / ${f.err.slice(0, 120)}`}`);
  } catch (e) {
    say(`file system of TEMP: failed: ${e?.message}`);
  }
}

// exitCode, not process.exit(): nothing printed may be cut off, and nothing here may turn the run red.
process.exitCode = 0;
try {
  if (shouldRun()) {
    say(`start (60 s in all, ${process.platform})`);
    const B = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bridge", "bridge.mjs")).href);
    await measure(B);
    say(`end after ${Date.now() - T0} ms`);
  }
} catch (e) {
  try {
    say(`the measurement could not run: ${e?.stack ?? e}`);
    say(`end after ${Date.now() - T0} ms (it did not finish)`);
  } catch {
    /* nothing is allowed to fail here */
  }
}
