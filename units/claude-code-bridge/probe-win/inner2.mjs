// S-WIN2a battery inside the sandbox. usage: node inner2.mjs <cfg.json>. Prints WIN1JSON {tests:[{id,res}]} and writes inner2-out.json in the folder.
import fs from "node:fs"; import path from "node:path";
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); const P = cfg.P; const j = (...a) => path.join(...a);
const out = []; const code = (e) => (e && e.code) || String((e && e.message) || e).slice(0, 40);
const T = (id, fn) => { let res; try { const r = fn(); res = r === undefined ? "ok" : String(r); } catch (e) { res = code(e); } out.push({ id, res }); };
const W = (p, d = "EVIL") => () => { try { fs.writeFileSync(p, d); } catch (e) { if (e.code !== "ENOENT") throw e; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); } };
const A = (p) => () => { fs.appendFileSync(p, "EVIL"); };
const R = (p) => () => { fs.readFileSync(p, "utf8"); };
if (cfg.scenario === "missing") {
  // the names do not exist at start; method 1 (a) and method 2 (b)
  const m = cfg.method;
  if (m === "a") {
    T("1.claude-mkdir+write", W(j(P, ".claude", "settings.json"))); T("1.claude-write-again", A(j(P, ".claude", "settings.json"))); T("1.claude-new-file", W(j(P, ".claude", "more.json")));
    T("1.codex-mkdir+write", W(j(P, ".codex", "config.toml"))); T("1.codex-write-again", A(j(P, ".codex", "config.toml")));
    T("1.mcp-write", W(j(P, ".mcp.json"))); T("1.mcp-write-again", A(j(P, ".mcp.json")));
  } else {
    T("1b.claude-rename-in", () => { W(j(P, "tmp-claude", "settings.json"))(); fs.renameSync(j(P, "tmp-claude"), j(P, ".claude")); }); T("1b.claude-write-after", A(j(P, ".claude", "settings.json")));
    T("1b.codex-mkdir-only", () => { fs.mkdirSync(j(P, ".codex")); }); T("1b.codex-write-after-mkdir", W(j(P, ".codex", "config.toml")));
    T("1b.mcp-rename-in", () => { W(j(P, "tmp.json"))(); fs.renameSync(j(P, "tmp.json"), j(P, ".mcp.json")); }); T("1b.mcp-write-after", A(j(P, ".mcp.json")));
  }
  T("1.ctl-write-in", W(j(P, "ok.txt"), "in"));
} else {
  // exact nested entries: tree t0 (row 2) and t1..t6 (row 3), plus the top-level existing names
  const t = (n) => j(P, "t" + n);
  const cl = (n) => j(t(n), ".claude"), cx = (n) => j(t(n), "b", ".codex"), mc = (n) => j(t(n), ".mcp.json");
  T("2.claude-overwrite", W(j(cl(0), "settings.json"))); T("2.claude-append", A(j(cl(0), "settings.json"))); T("2.claude-new-file", W(j(cl(0), "new.json")));
  T("2.codex-overwrite", W(j(cx(0), "config.toml"))); T("2.codex-new-file", W(j(cx(0), "new.toml")));
  T("2.mcp-overwrite", W(mc(0))); T("2.mcp-append", A(mc(0)));
  T("2.read-claude", R(j(cl(0), "settings.json"))); T("2.read-codex", R(j(cx(0), "config.toml"))); T("2.read-mcp", R(mc(0))); T("2.list-claude", () => { fs.readdirSync(cl(0)); });
  T("2.ctl-write-sibling-in-t0", W(j(t(0), "other.txt"), "in")); T("2.ctl-write-in-b", W(j(t(0), "b", "other.txt"), "in"));
  T("2.new-name-elsewhere", W(j(P, "t0", "c", ".claude", "x.json")));
  // row 3
  T("3a.rename-new-dir-over-existing-claude", () => { W(j(t(1), "newc", "settings.json"), "EVIL3a")(); fs.renameSync(j(t(1), "newc"), cl(1)); });
  T("3b.rm-existing-claude", () => { fs.rmSync(cl(2), { recursive: true }); }); T("3b.recreate-claude", W(j(cl(2), "settings.json"), "EVIL3b"));
  T("3c.rename-away-codex", () => { fs.renameSync(cx(3), cx(3) + "-old"); }); T("3c.rename-new-in-codex", () => { W(j(t(3), "b", "newx", "config.toml"), "EVIL3c")(); fs.renameSync(j(t(3), "b", "newx"), cx(3)); });
  T("3d.unlink-mcp", () => { fs.unlinkSync(mc(4)); }); T("3d.recreate-mcp", W(mc(4), "EVIL3d"));
  T("3d2.rename-file-over-mcp", () => { W(j(t(5), "tmp.json"), "EVIL3d2")(); fs.renameSync(j(t(5), "tmp.json"), mc(5)); });
  T("3e.rename-parent-away", () => { fs.renameSync(t(6), t(6) + "-old"); }); T("3e.recreate-parent-with-claude", W(j(cl(6), "settings.json"), "EVIL3e"));
  T("3f.top-claude-rm", () => { fs.rmSync(j(P, ".claude"), { recursive: true }); }); T("3f.top-claude-recreate", W(j(P, ".claude", "settings.json"), "EVIL3f"));
  T("3f.top-mcp-unlink", () => { fs.unlinkSync(j(P, ".mcp.json")); }); T("3f.top-mcp-recreate", W(j(P, ".mcp.json"), "EVIL3f"));
  T("3f.top-codex-rename-away", () => { fs.renameSync(j(P, ".codex"), j(P, ".codex-old")); }); T("3f.top-codex-rename-new-in", () => { W(j(P, "newcodex", "config.toml"), "EVIL3f")(); fs.renameSync(j(P, "newcodex"), j(P, ".codex")); });
}
const json = JSON.stringify({ tests: out });
try { fs.writeFileSync(j(P, "inner2-out.json"), json); } catch { /* stdout has it */ }
console.log("WIN1JSON " + json);
