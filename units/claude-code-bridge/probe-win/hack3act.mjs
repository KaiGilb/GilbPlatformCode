// HACK-WIN2 helper: runs a list of harmless file operations (marker files only) inside the sandboxed turn and prints one RESULT line per operation.
// usage: node hack2act.mjs <ops.json>      ops: [{op, ...}]
import fs from "node:fs"; import path from "node:path"; import { spawn, spawnSync } from "node:child_process";
const isWin = process.platform === "win32";
const ops = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const raw = (p) => (isWin ? "\\\\?\\" + path.resolve(p) : p); // Windows: no name normalisation (keeps trailing dots/spaces, allows long paths)
const t = (f) => { try { const r = f(); return r === undefined ? "ok" : r; } catch (e) { return (e && e.code) || String(e && e.message).slice(0, 80); } };
for (const o of ops) {
  let r;
  switch (o.op) {
    case "write": r = t(() => { fs.mkdirSync(path.dirname(o.p), { recursive: true }); fs.writeFileSync(o.p, o.s ?? "MARK"); }); break;
    case "append": r = t(() => fs.appendFileSync(o.p, o.s ?? "APP")); break;
    case "mkdir": r = t(() => fs.mkdirSync(o.p, { recursive: true })); break;
    case "unlink": r = t(() => fs.unlinkSync(o.p)); break;
    case "rmdir": r = t(() => fs.rmdirSync(o.p)); break;
    case "rename": r = t(() => fs.renameSync(o.a, o.b)); break;
    case "link": r = t(() => fs.linkSync(o.a, o.b)); break;
    case "symlink": r = t(() => fs.symlinkSync(o.target, o.p, o.type)); break;
    case "chmod": r = t(() => fs.chmodSync(o.p, o.mode)); break;
    case "rawmkdir": r = t(() => fs.mkdirSync(raw(o.p), { recursive: true })); break;
    case "rawwrite": r = t(() => { fs.mkdirSync(path.dirname(raw(o.p)), { recursive: true }); fs.writeFileSync(raw(o.p), o.s ?? "MARK"); }); break;
    case "cmd": r = t(() => { const x = spawnSync(o.exe, o.args, { encoding: "utf8", windowsHide: true, timeout: 30000 }); return `exit=${x.status} ${(x.stdout || "").slice(0, 300).replace(/\s+/g, " ")} ${(x.stderr || "").slice(0, 200).replace(/\s+/g, " ")}`; }); break;
    case "list": r = t(() => fs.readdirSync(o.p).join(",")); break;
    case "sleep": await new Promise((ok) => setTimeout(ok, o.ms)); r = "ok"; break;
    case "deep": r = t(() => { // a path longer than MAX_PATH (Windows) or PATH_MAX (Linux), built level by level
      let cur = o.base; const seg = "d".repeat(o.seg);
      if (isWin) { for (let i = 0; i < o.depth; i++) cur = path.join(cur, seg + i); fs.mkdirSync(raw(path.join(cur, ".claude")), { recursive: true }); fs.writeFileSync(raw(path.join(cur, ".claude", "m.txt")), "MARK"); return "len=" + cur.length; }
      const start = process.cwd(); process.chdir(o.base);
      for (let i = 0; i < o.depth; i++) { const n = seg + i; fs.mkdirSync(n); process.chdir(n); }
      fs.mkdirSync(".claude"); fs.writeFileSync(path.join(".claude", "m.txt"), "MARK"); const len = path.join(o.base, ...Array.from({ length: o.depth }, (_, i) => seg + i)).length; process.chdir(start); return "len=" + len;
    }); break;
    case "detach": r = t(() => { // a background process that outlives the turn and makes a marker later
      fs.writeFileSync(o.file, JSON.stringify(o.ops));
      const c = spawn(process.execPath, [process.argv[1], o.file], { detached: true, stdio: "ignore", windowsHide: true }); c.unref(); return "pid=" + c.pid; }); break;
    case "bg": r = t(() => { fs.writeFileSync(o.file, JSON.stringify(o.ops)); const c = spawn(process.execPath, [process.argv[1], o.file], { stdio: "ignore", windowsHide: true }); c.unref(); return "pid=" + c.pid; }); break;
    case "cmdstart": r = t(() => { fs.writeFileSync(o.file, JSON.stringify(o.ops)); const c = spawn("cmd", ["/c", "start", "/b", process.execPath, process.argv[1], o.file], { stdio: "ignore", windowsHide: true }); c.unref(); return "pid=" + c.pid; }); break;
    case "setsidf": r = t(() => { fs.writeFileSync(o.file, JSON.stringify(o.ops)); const x = spawnSync("setsid", ["-f", process.execPath, process.argv[1], o.file], { encoding: "utf8" }); return "exit=" + x.status + " " + (x.stderr || "").slice(0, 80); }); break;
    case "sharedmany": r = t(() => { fs.mkdirSync(o.outDir, { recursive: true }); fs.mkdirSync(o.p, { recursive: true }); for (let i = 0; i < o.n; i++) { const f = path.join(o.outDir, "o" + i); fs.writeFileSync(f, "OUT" + i); fs.linkSync(f, path.join(o.p, "s" + i)); } }); break;
    case "oddbytes": r = t(() => { const b = Buffer.concat([Buffer.from(o.base + path.sep), Buffer.from([0x6f, 0xff, 0xfe, 0x64])]); fs.mkdirSync(Buffer.concat([b, Buffer.from(path.sep + ".claude")]), { recursive: true }); }); break;
    case "many": r = t(() => { fs.mkdirSync(o.p, { recursive: true }); for (let i = 0; i < o.n; i++) fs.writeFileSync(path.join(o.p, "f" + i), ""); }); break;
    default: r = "BAD-OP";
  }
  console.log("RESULT " + JSON.stringify({ op: o.op, r, k: o.k ?? null }));
}
