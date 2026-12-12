// S-WIN2d-2 helpers (probe branch only, never landed): the standard-user measurements M3 to M5. Used by proof2b.mjs when PROBE_SIGDIR is set.
// The administrator side is a watcher loop in the workflow: it answers "req-<tag>.json" in SIGDIR by running adminlist.ps1 and writing "ack-<tag>.json".
import fs from "node:fs"; import path from "node:path"; import { spawnSync, execFile } from "node:child_process";
export const SIGDIR = process.env.PROBE_SIGDIR || "";
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
/** Ask the administrator watcher for a process listing (everything created since sinceMs). Returns {rows, ms} or {error}. */
export async function sig(tag, sinceMs, extra = {}) {
  const id = String(++n).padStart(2, "0") + "-" + String(tag).replace(/[^A-Za-z0-9_.-]/g, "_"); const req = path.join(SIGDIR, `req-${id}.json`), ack = path.join(SIGDIR, `ack-${id}.json`);
  const t0 = Date.now(); fs.writeFileSync(req + ".tmp", JSON.stringify({ id, since: new Date(sinceMs).toISOString(), ...extra })); fs.renameSync(req + ".tmp", req);
  while (Date.now() - t0 < 120000) { if (fs.existsSync(ack)) { await wait(100); try { return { id, ms: Date.now() - t0, ...JSON.parse(fs.readFileSync(ack, "utf8").replace(/^\uFEFF/, "")) }; } catch (e) { return { id, error: String(e) }; } } await wait(250); }
  return { id, error: "no answer from the administrator watcher in 120 s" };
}
export const ps = (script, ms = 60000) => { const t0 = Date.now(); const r = spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: ms, windowsHide: true }); return { status: r.status, ms: Date.now() - t0, stdout: (r.stdout || "").trim().slice(0, 6000), stderr: (r.stderr || "").trim().slice(0, 3000), error: r.error ? String(r.error.message) : null }; };
export const run = (file, args, ms = 60000) => { const t0 = Date.now(); const r = spawnSync(file, args, { encoding: "utf8", timeout: ms, windowsHide: true }); return { status: r.status, ms: Date.now() - t0, stdout: (r.stdout || "").trim().slice(0, 6000), stderr: (r.stderr || "").trim().slice(0, 3000), error: r.error ? String(r.error.message) : null }; };
export const whoamiGroups = () => run("whoami", ["/groups"]).stdout;
export const alivePid = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
/** The list part of endCodexTurnLeftovers, character for character as in bridge.ts at cf5adc31 (prefix CodexSandbox), then a count. */
export const bridgeListScript = (sinceIso) => `$ErrorActionPreference='Stop'; $since=[datetime]::Parse('${sinceIso}').ToUniversalTime(); function Mine { Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $since } | Where-Object { $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner; $o -and $o.User -like 'CodexSandbox*' } }; Write-Output ("MINE " + @(Mine).Count)`;
/** The same filter without the owner test, printing per process: pid, name, whether CreationDate was readable, the GetOwner ReturnValue and User. */
export const diagScript = (sinceIso) => `$ErrorActionPreference='Continue'; $since=[datetime]::Parse('${sinceIso}').ToUniversalTime(); $all=@(Get-CimInstance Win32_Process); Write-Output ("TOTAL " + $all.Count + " NOCREATIONDATE " + @($all | Where-Object { -not $_.CreationDate }).Count); foreach ($p in $all) { if ($p.ProcessId -ne $PID -and $p.CreationDate -and $p.CreationDate.ToUniversalTime() -ge $since) { $rv='?'; $u='?'; $err=''; try { $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner -ErrorAction Stop; $rv=$o.ReturnValue; $u=$o.User } catch { $err=$_.Exception.Message }; Write-Output ("PROC pid=" + $p.ProcessId + " name=" + $p.Name + " creationReadable=True rv=" + $rv + " user=[" + $u + "] err=" + $err) } }`;
