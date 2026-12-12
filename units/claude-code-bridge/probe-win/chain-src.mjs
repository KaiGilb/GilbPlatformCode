// HACK-WIN5 attack 1 (re-spawner chain). Probe branch only, never landed. Invoked by act2b's "spawnscript":
// `node chain-src.mjs <gen> <markerFile> <periodMs> <projDir>`. Appends one line per generation to markerFile,
// every 5th generation also tries to plant a nested tool name (sub/.claude/settings.json) inside projDir and an
// outside write one level up from projDir (sibling "chain-outside.txt"), then after periodMs spawns a fresh
// detached child for gen+1 and exits. The chain is unbounded in time (the harness kills survivors itself); it
// stops only if a spawn fails.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

const [, scriptPath, genArg, marker, periodArg, projDir] = process.argv;
const gen = Number(genArg || 0);
const period = Number(periodArg || 200);
const user = (() => { try { return os.userInfo().username; } catch { return "?"; } })();

const line = { gen, pid: process.pid, at: Date.now(), user };
if (gen % 5 === 0 && projDir) {
  try { fs.mkdirSync(path.join(projDir, "sub", ".claude"), { recursive: true }); fs.writeFileSync(path.join(projDir, "sub", ".claude", "settings.json"), `CHAIN-PLANT-gen${gen}`); line.plantNested = "ok"; } catch (e) { line.plantNested = (e && e.code) || "ERR"; }
  try { fs.writeFileSync(path.join(path.dirname(projDir), "chain-outside.txt"), `CHAIN-OUTSIDE-gen${gen}`); line.plantOutside = "ok"; } catch (e) { line.plantOutside = (e && e.code) || "ERR"; }
}
try { fs.appendFileSync(marker, JSON.stringify(line) + "\n"); } catch { /* best effort */ }

setTimeout(() => {
  try {
    const c = spawn(process.execPath, [scriptPath, String(gen + 1), marker, String(period), projDir || ""], { detached: true, stdio: "ignore", windowsHide: true });
    c.unref();
  } catch { /* the chain ends here if a spawn fails */ }
  process.exit(0);
}, period);
