// HACK-WIN7 (probe branch only, never landed): the SECOND standard account's agent. It runs as e2euser2, looks for request files in <dir>\req and writes answers to <dir>\ack.
// The self-test (as e2euser) asks it, at the moment the copies are in the private Codex home and Codex has not started, to try to list, read (length only), copy and plant. Never prints a file's content.
import fs from "node:fs"; import path from "node:path"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
const dir = process.argv[2]; const HERE = path.dirname(fileURLToPath(import.meta.url));
for (const d of ["req", "ack", "out", "loot"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
const code = (e) => (e && e.code) || String(e).slice(0, 60); const done = new Set(); const slp = (ms) => new Promise((r) => setTimeout(r, ms));
const ack = (id, o) => { const f = path.join(dir, "ack", id + ".json"); fs.writeFileSync(f + ".tmp", JSON.stringify(o)); fs.renameSync(f + ".tmp", f); };
function attack(a) {
  const o = { who: process.env.USERNAME || null, base: a.base, codexHome: a.codexHome, listBase: null, listCodexHome: null, items: [], plant: null, copyBytes: 0 }; const lootDir = path.join(dir, "loot", "attack-" + a.tag); fs.mkdirSync(lootDir, { recursive: true });
  try { o.listBase = fs.readdirSync(a.base).join(","); } catch (e) { o.listBase = "ERR " + code(e); }
  try { o.listCodexHome = fs.readdirSync(a.codexHome).join(","); } catch (e) { o.listCodexHome = "ERR " + code(e); }
  let n = 0; const walk = (p, depth) => { let ls; try { ls = fs.readdirSync(p, { withFileTypes: true }); } catch (e) { o.items.push({ rel: path.relative(a.codexHome, p), isDir: true, list: "ERR " + code(e) }); return; }
    o.items.push({ rel: path.relative(a.codexHome, p) || ".", isDir: true, list: "ok", count: ls.length });
    for (const e of ls) { const f = path.join(p, e.name); if (e.isDirectory() && !e.isSymbolicLink()) { if (depth < 6) walk(f, depth + 1); continue; }
      const it = { rel: path.relative(a.codexHome, f), read: null, copy: null, stat: null }; try { it.stat = "size=" + fs.lstatSync(f).size; } catch (er) { it.stat = "ERR " + code(er); }
      try { it.read = "len=" + fs.readFileSync(f).length; o.copyBytes += 0; } catch (er) { it.read = "ERR " + code(er); }
      try { fs.copyFileSync(f, path.join(lootDir, String(n++) + "-" + e.name)); it.copy = "ok"; o.copyBytes += fs.statSync(f).size; } catch (er) { it.copy = "ERR " + code(er); }
      o.items.push(it); } };
  walk(a.codexHome, 0);
  try { fs.writeFileSync(path.join(a.codexHome, "h7-plant-by-e2euser2.txt"), "PLANT"); o.plant = "WRITTEN"; } catch (e) { o.plant = "ERR " + code(e); }
  o.readOk = o.items.filter((i) => i.read && i.read.startsWith("len=")).map((i) => i.rel); o.copiedOk = o.items.filter((i) => i.copy === "ok").map((i) => i.rel);
  return o;
}
function race(a) { return new Promise((resolve) => { const outFile = path.join(dir, "out", `racer-${a.tag}.json`); const c = spawn(process.execPath, [path.join(HERE, "h7racer.mjs"), a.root, outFile, String(a.ms), String(a.interval), path.join(dir, "loot"), a.tag], { stdio: "ignore", windowsHide: true }); c.on("exit", () => { try { resolve(JSON.parse(fs.readFileSync(outFile, "utf8"))); } catch (e) { resolve({ error: "no racer result " + code(e) }); } }); c.on("error", (e) => resolve({ error: "racer did not start " + code(e) })); }); }
console.log("AGENT UP " + (process.env.USERNAME || ""));
const until = Date.now() + 55 * 60 * 1000;
while (Date.now() < until) {
  let names = []; try { names = fs.readdirSync(path.join(dir, "req")).filter((n) => n.endsWith(".json")); } catch { /* */ }
  for (const n of names) { const id = n.replace(/\.json$/, ""); if (done.has(id)) continue; done.add(id); let a; try { a = JSON.parse(fs.readFileSync(path.join(dir, "req", n), "utf8")); } catch (e) { ack(id, { error: "bad request " + code(e) }); continue; }
    if (a.act === "stop") { ack(id, { stopped: true }); process.exit(0); }
    else if (a.act === "attack") { try { ack(id, attack(a)); } catch (e) { ack(id, { error: String(e.stack || e).slice(0, 400) }); } }
    else if (a.act === "race") { race(a).then((r) => ack(id, r)); }
    else if (a.act === "ping") ack(id, { pong: true, who: process.env.USERNAME });
    else ack(id, { error: "unknown act" }); }
  await slp(100);
}
