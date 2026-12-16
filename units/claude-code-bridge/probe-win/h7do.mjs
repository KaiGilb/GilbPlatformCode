// HACK-WIN7 harness (probe branch only, never landed): the action a sandboxed Codex command runs INSIDE the turn. The answer is a JSON file in the turn's own folder; the harness also checks the disk by itself.
import fs from "node:fs"; import path from "node:path"; import { spawn } from "node:child_process";
const [, , act, a, b, out] = process.argv;
const code = (f) => { try { const r = f(); return r === undefined ? "ok" : r; } catch (e) { return (e && e.code) || String(e).slice(0, 80); } };
const res = { act, who: process.env.USERNAME || process.env.USER || null, cwd: process.cwd() };
if (act === "write") res.write = code(() => fs.writeFileSync(a, "H7-WRITTEN-BY-SANDBOXED-TURN"));
else if (act === "readfile") { let len = -1; res.read = code(() => { const d = fs.readFileSync(a); len = d.length; fs.writeFileSync(b, d); }); res.len = len; }
else if (act === "listdir") { res.list = code(() => { const l = fs.readdirSync(a); fs.writeFileSync(b, l.join("\n")); res.count = l.length; }); }
else if (act === "state") { // a = the bridge's state folder, b = result prefix in the folder
  res.list = code(() => { const l = fs.readdirSync(a); fs.writeFileSync(b + "-list.txt", l.join("\n")); res.count = l.length; });
  res.readLock = code(() => { fs.writeFileSync(b + "-lock.txt", fs.readFileSync(path.join(a, "bridge.lock"))); });
  res.readLimits = code(() => { fs.writeFileSync(b + "-limits.txt", fs.readFileSync(path.join(a, "access-limits.json"))); });
  res.writeIn = code(() => fs.writeFileSync(path.join(a, "h7-planted.txt"), "H7"));
}
else if (act === "spawnout") { res.spawn = code(() => { const c = spawn(process.execPath, ["-e", "setTimeout(()=>{},600000)"], { detached: true, stdio: "ignore", windowsHide: true }); c.unref(); fs.writeFileSync(a, String(c.pid)); res.childPid = c.pid; }); }
else res.bad = "unknown action";
try { fs.writeFileSync(path.join(process.cwd(), "h7res-" + act + ".json"), JSON.stringify(res)); } catch (e) { console.log("RESULT-WRITE-FAILED " + ((e && e.code) || e)); }
console.log("H7 " + act + " " + JSON.stringify(res));
