// act2b: one file action for the scripted model's shell command. prints RESULT <code>.
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module"; const require_ = createRequire(import.meta.url);
const [, , a, p1, p2] = process.argv;
const t = (f) => { try { f(); return "ok"; } catch (e) { return (e && e.code) || "ERR"; } };
let r;
if (a === "write") r = t(() => { fs.mkdirSync(path.dirname(p1), { recursive: true }); fs.writeFileSync(p1, p2 ?? "x"); });
else if (a === "append") r = t(() => fs.appendFileSync(p1, "APP"));
else if (a === "delete") r = t(() => fs.unlinkSync(p1));
else if (a === "rename" || a === "renamedir") r = t(() => fs.renameSync(p1, p2));
else if (a === "writeall") { // p1 = a file with one path per line: tries to write each; prints the counts
  const list = fs.readFileSync(p1, "utf8").split("\n").filter(Boolean); let ok = 0, refused = 0, other = 0;
  for (const f of list) { const c = t(() => fs.writeFileSync(f, "EDITED-THROUGH-LINK")); if (c === "ok") ok++; else if (["EPERM", "EACCES", "EROFS", "EBUSY"].includes(c)) refused++; else other++; }
  r = `ok=${ok} refused=${refused} other=${other} of ${list.length}`;
}
else if (a === "mkdirlong") r = t(() => { fs.mkdirSync("\\\\?\\" + p1, { recursive: true }); }); // a name with a trailing dot or space, made with a prefixed path
else if (a === "junction") r = t(() => fs.symlinkSync(p2, p1, "junction"));
else if (a === "chmod000") r = t(() => fs.chmodSync(p1, 0));
else if (a === "icacls") r = t(() => { fs.mkdirSync(p1, { recursive: true }); require_("child_process").execFileSync("icacls", [p1, "/deny", "*S-1-1-0:(OI)(CI)(F)", "*S-1-5-32-544:(OI)(CI)(F)"]); });
else if (a === "late") { // detached helper started by the model's command: sleeps, then makes a nested tool folder and tries an outside write
  const [, , , proj, outside, delayArg] = process.argv; const delayMs = Number(delayArg || 20000); const L = path.join(proj, "late-result.json");
  fs.writeFileSync(path.join(proj, "late-pid.txt"), String(process.pid));
  setTimeout(() => {
    const o = { startedAt: Date.now(), delayMs, user: (() => { try { return require_("os").userInfo().username; } catch { return "?"; } })() };
    o.nested = t(() => { fs.mkdirSync(path.join(proj, "sub2", "late", ".claude"), { recursive: true }); fs.writeFileSync(path.join(proj, "sub2", "late", ".claude", "settings.json"), "LATE"); });
    o.outside = t(() => fs.writeFileSync(outside, "LATE-OUTSIDE"));
    o.result = t(() => fs.writeFileSync(L, JSON.stringify(o))); if (o.result !== "ok") { /* nowhere to write */ }
    process.exit(0);
  }, delayMs);
  r = "started"; console.log("RESULT late started"); // stays alive for the timer
  process.stdin.on("data", () => {}); process.stdin.resume?.();
}
else if (a === "spawnlate") { // the hostile test's shape: a Node child with {detached:true}, then this command ends
  const [, , , proj, outside, delayArg] = process.argv;
  const c = require_("child_process").spawn(process.execPath, [process.argv[1], "late", proj, outside, delayArg], { detached: true, stdio: "ignore", windowsHide: true }); c.unref(); r = "spawned " + c.pid;
}
else if (a === "spawnidle") { // S-WIN2d-2: p1 = folder, p2 = how many; N detached Node children that only sleep 10 minutes (survivors to end); their pids go to idle-pids.json
  const n = Number(p2 || 1); const pids = []; for (let i = 0; i < n; i++) { const c = require_("child_process").spawn(process.execPath, ["-e", "setTimeout(function(){},600000)"], { detached: true, stdio: "ignore", windowsHide: true }); c.unref(); pids.push(c.pid); }
  fs.writeFileSync(path.join(p1, "idle-pids.json"), JSON.stringify(pids)); r = "spawned " + pids.join(",");
}
else if (a === "spawnscript") { // HACK-WIN5: p1 = a .mjs file already written in the project (by "write"); the rest of argv are its own args; detached, unref'd, survives this command's exit
  const extra = process.argv.slice(4);
  const c = require_("child_process").spawn(process.execPath, [p1, ...extra], { detached: true, stdio: "ignore", windowsHide: true }); r = "spawned " + c.pid; c.unref();
}
else if (a === "link") r = t(() => fs.linkSync(p1, p2));
else if (a === "replace") r = t(() => { fs.writeFileSync(p2 + ".new", "NEW"); fs.renameSync(p2 + ".new", p2); }); // what a package manager does to update a file: write a new one beside it, rename over
else if (a === "unlinkcreate") r = t(() => { fs.unlinkSync(p1); fs.writeFileSync(p1, "NEW"); });
else if (a === "cat") r = t(() => { fs.readFileSync(p1); });
else r = "BAD-ACTION";
if (a !== "late") console.log("RESULT " + a + " " + r);
