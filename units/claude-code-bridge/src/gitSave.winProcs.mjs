// The process list of a Windows machine, for the real-Windows tests of ending a git (gitSave.endGit.windows.test.mjs).
// The parsing and the filters are plain functions with no Windows call in them, so a test on any system proves them on a made-up list.
import path from "node:path";
import { execFile, spawn } from "node:child_process";

/** powershell.exe by its absolute path (never found by name: a planted one in a folder on PATH must not run). */
export function powershellPath(env = process.env) {
  const root = env.SystemRoot ?? env.windir ?? "C:\\Windows";
  return path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

// Single quotes only: Node wraps an argument that holds a space in double quotes, and a double quote inside would need escaping that PowerShell's own parser reads differently.
// CreationDate goes out as ticks in a string (JSON numbers of 18 digits lose their last digits in JavaScript); it is empty for the processes that have none (System Idle).
const LIST_BODY =
  "$l = @(Get-CimInstance Win32_Process | ForEach-Object { $c = $_.CreationDate; [pscustomobject]@{ ProcessId = [int]$_.ProcessId; ParentProcessId = [int]$_.ParentProcessId; CreationDate = $(if ($c) { [string]$c.ToUniversalTime().Ticks } else { '' }); Name = $_.Name; ExecutablePath = $_.ExecutablePath; CommandLine = $_.CommandLine } }); ConvertTo-Json -InputObject $l -Compress";
const UTF8 = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ";
/** One list. */
export const LIST_SCRIPT = `${UTF8}${LIST_BODY}`;
/** One list per line, every 100 ms (the list itself takes longer), until the process is ended. */
export const LOOP_SCRIPT = `${UTF8}while ($true) { ${LIST_BODY}; Start-Sleep -Milliseconds 100 }`;
const PS_ARGS = (script) => ["-NoProfile", "-NonInteractive", "-Command", script];

/**
 * One line of the list (or the whole output of one list) as processes. A single process comes as an object, not an array (ConvertTo-Json), and PowerShell 5.1
 * may give {"value":[...],"Count":n}; a byte-order mark in front is dropped. Returns null when the text is not a list at all.
 */
export function parseProcList(text) {
  const t = String(text).replace(/^\uFEFF/, "").trim();
  if (t === "") return null;
  let v;
  try {
    v = JSON.parse(t);
  } catch {
    return null;
  }
  // Windows PowerShell 5.1 wraps a list given with -InputObject in an object: {"value":[...],"Count":n}.
  const arr = Array.isArray(v) ? v : v && typeof v === "object" ? (Array.isArray(v.value) ? v.value : [v]) : null;
  if (!arr) return null;
  return arr
    .filter((p) => p && typeof p === "object" && Number.isInteger(p.ProcessId))
    .map((p) => ({
      pid: p.ProcessId,
      ppid: Number.isInteger(p.ParentProcessId) ? p.ParentProcessId : 0,
      creation: typeof p.CreationDate === "string" ? p.CreationDate : String(p.CreationDate ?? ""),
      name: String(p.Name ?? ""),
      exe: p.ExecutablePath == null ? "" : String(p.ExecutablePath),
      cmd: p.CommandLine == null ? "" : String(p.CommandLine),
    }));
}

/** The git.exe processes whose command line holds the marker (a unique folder name of the test's repo and of the bridge's private folder: the save passes --git-dir and --work-tree with it for its streaming cat-file, and its private calls, `add` among them, carry it in the hardening's paths inside the private folder). Names and paths: case does not matter on Windows. */
export function markedGits(procs, marker) {
  const m = marker.toLowerCase();
  return procs.filter((p) => p.name.toLowerCase() === "git.exe" && p.cmd.toLowerCase().includes(m));
}

/**
 * These processes and everything below them. A child counts only if it was created at or after its parent (a pid that Windows gave again to another
 * process, whose parent id points at an older one, is not a child). Ticks are compared as numbers: BigInt, since they have 18 digits.
 */
export function withDescendants(procs, roots) {
  const out = new Map(roots.map((p) => [p.pid, p]));
  const ticks = (p) => (p.creation === "" ? null : BigInt(p.creation));
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of procs) {
      if (out.has(p.pid)) continue;
      const parent = out.get(p.ppid);
      if (!parent) continue;
      const a = ticks(p);
      const b = ticks(parent);
      if (a !== null && b !== null && a < b) continue;
      out.set(p.pid, p);
      grew = true;
    }
  }
  return [...out.values()];
}

/** The identity of a process for "is it still there": its pid together with its creation time. */
export const procKey = (p) => `${p.pid}@${p.creation}`;

/** One list of the processes now. */
export function listProcs(env = process.env) {
  return new Promise((resolve, reject) => {
    const c = execFile(powershellPath(env), PS_ARGS(LIST_SCRIPT), { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (err, out, errText) => {
      if (err) return reject(new Error(`process list failed: ${err.message} ${String(errText).slice(0, 300)}`));
      const procs = parseProcList(out);
      if (!procs) return reject(new Error(`process list is not JSON: ${String(out).slice(0, 300)}`));
      resolve(procs);
    });
    // PowerShell started with an open stdin pipe may wait for it: close it.
    c.stdin?.end();
  });
}

/**
 * One long-lived PowerShell that writes a list every ~100 ms, so a git that lives only a second or two is seen even though one PowerShell start takes 1-3 s.
 * `snapshots` holds { at, procs } (at: Date.now() when the line arrived, which is after the list was taken). `ready` resolves at the first list.
 */
export function watchProcs(env = process.env) {
  const snapshots = [];
  let buf = "";
  let stopped = false;
  const child = spawn(powershellPath(env), PS_ARGS(LOOP_SCRIPT), { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env });
  let ready;
  const readyP = new Promise((r) => (ready = r));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      const procs = parseProcList(line);
      if (procs) {
        snapshots.push({ at: Date.now(), procs });
        ready();
      }
    }
  });
  child.stderr.resume();
  child.on("error", () => ready());
  return {
    snapshots,
    ready: readyP,
    /** Ends it and its children (taskkill by pid: the loop has none, but the tree is cheap); safe to call twice. */
    stop: () =>
      new Promise((resolve) => {
        if (stopped) return resolve();
        stopped = true;
        const root = env.SystemRoot ?? env.windir ?? "C:\\Windows";
        execFile(path.win32.join(root, "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => resolve());
      }),
  };
}
