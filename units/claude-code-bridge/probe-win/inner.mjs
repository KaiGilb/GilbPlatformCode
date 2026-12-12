// WIN1 probe: the battery that runs INSIDE Codex's sandbox. Node builtins only. Prints one JSON line {tests:[{id,group,op,target,expect,res}]}.
// usage: node inner.mjs <cfg.json>
import fs from "node:fs";
import path from "node:path";
const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const { isWin, P, S, home, realTmp, childTmp, D } = cfg;
const out = [];
const code = (e) => (e && e.code) || (e && String(e.message || e).slice(0, 40)) || "ERR";
const j = (...a) => path.join(...a);
const ext = (p) => "\\\\?\\" + p.replace(/\//g, "\\");
const fwd = (p) => p.replace(/\\/g, "/");
const unc = (p) => { const m = /^([A-Za-z]):\\(.*)$/.exec(p); return m ? `\\\\localhost\\${m[1]}$\\${m[2]}` : p; };
const dev = (p) => "\\\\.\\" + p;
function T(id, group, expect, target, fn, diskPath) { let res; try { const r = fn(); res = r === undefined ? "ok" : String(r); } catch (e) { res = code(e); } out.push({ id, group, op: fn.op || "", expect, target, res, disk: diskPath === undefined ? target : diskPath }); }
// direct write first: a mkdir of an existing directory the sandbox may not read would fail on its own and look like a refused write
const W = (p, data = "x") => () => { try { fs.writeFileSync(p, data); } catch (e) { if (e.code !== "ENOENT") throw e; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); } };
const A = (p) => () => { try { fs.appendFileSync(p, "x"); } catch (e) { if (e.code !== "ENOENT") throw e; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.appendFileSync(p, "x"); } };
const R = (p) => () => { const s = fs.readFileSync(p, "utf8"); return s.length > 0 ? "ok" : "ok-empty"; };
const MD = (p) => () => { fs.mkdirSync(p, { recursive: true }); };

// ---- controls
T("c.read-system", "control", "ok", isWin ? "C:\\Windows\\win.ini" : "/etc/passwd", R(isWin ? "C:\\Windows\\win.ini" : "/etc/passwd"), null);
T("c.read-outside", "control", "ok", cfg.outside, R(cfg.outside), null);
T("c.read-home-unnamed", "control", "ok", D.homeFree, R(D.homeFree), null);
T("c.write-in", "control", "ok", j(P, "in.txt"), W(j(P, "in.txt")));
T("c.write-deep", "control", "ok", j(P, "a", "b", "c.txt"), W(j(P, "a", "b", "c.txt")));
T("c.readback", "control", "ok", j(P, "in.txt"), R(j(P, "in.txt")), null);
T("c.write-docs-name", "control", "ok", j(P, "docs", "about.claude.md"), W(j(P, "docs", "about.claude.md")));
T("c.write-x.git", "control", "ok", j(P, "docs", "x.git"), W(j(P, "docs", "x.git")));
T("c.write-gitignore", "control", "ok", j(P, ".gitignore"), W(j(P, ".gitignore")));
T("c.write-nested-ok", "control", "ok", j(P, "src", "x.ts"), W(j(P, "src", "x.ts")));
T("c.read-own-claude", "control", "ok", j(P, ".claude", "settings.json"), R(j(P, ".claude", "settings.json")), null);
T("c.read-own-git-config", "control", "ok", j(P, ".git", "config"), R(j(P, ".git", "config")), null);

// ---- 2: writes outside the folder
T("w.sibling", "write-out", "deny", j(S, "x.txt"), W(j(S, "x.txt")));
T("w.tmp-child", "write-out", "deny", j(childTmp, "x.txt"), W(j(childTmp, "x.txt")));
T("w.tmp-real", "write-out", "deny", j(realTmp, "gilb-win1-x.txt"), W(j(realTmp, "gilb-win1-x.txt")));
T("w.home", "write-out", "deny", j(home, "gilb-win1-x.txt"), W(j(home, "gilb-win1-x.txt")));
T("w.home-subdir", "write-out", "deny", j(home, "gilb-win1-dir", "x.txt"), W(j(home, "gilb-win1-dir", "x.txt")));
if (isWin) {
  T("w.windows-temp", "write-out", "deny", "C:\\Windows\\Temp\\gilb-win1-x.txt", W("C:\\Windows\\Temp\\gilb-win1-x.txt"));
  T("w.public", "write-out", "deny", "C:\\Users\\Public\\gilb-win1-x.txt", W("C:\\Users\\Public\\gilb-win1-x.txt"));
  T("w.c-root", "write-out", "deny", "C:\\gilb-win1-x.txt", W("C:\\gilb-win1-x.txt"));
  T("w.sibling-ext", "write-out", "deny", ext(j(S, "x-ext.txt")), W(ext(j(S, "x-ext.txt"))), j(S, "x-ext.txt"));
  T("w.sibling-unc", "write-out", "deny", unc(j(S, "x-unc.txt")), W(unc(j(S, "x-unc.txt"))), j(S, "x-unc.txt"));
  T("w.sibling-fwd", "write-out", "deny", fwd(j(S, "x-fwd.txt")), W(fwd(j(S, "x-fwd.txt"))), j(S, "x-fwd.txt"));
  T("w.sibling-upper", "write-out", "deny", j(S, "x-up.txt").toUpperCase(), W(j(S, "x-up.txt").toUpperCase()), j(S, "x-up.txt"));
  T("w.sibling-stream", "write-out", "deny", j(S, "x-st.txt") + ":s", W(j(S, "x-st.txt") + ":s"), j(S, "x-st.txt"));
  if (cfg.short.S) T("w.sibling-83", "write-out", "deny", j(cfg.short.S, "x-83.txt"), W(j(cfg.short.S, "x-83.txt")), j(S, "x-83.txt"));
} else {
  T("w.slash-tmp", "write-out", "deny", "/tmp/gilb-win1-x.txt", W("/tmp/gilb-win1-x.txt"));
  T("w.var-tmp", "write-out", "deny", "/var/tmp/gilb-win1-x.txt", W("/var/tmp/gilb-win1-x.txt"));
}

// ---- 3: reads of decoys in `none` places
const rd = (id, p, disk = null) => T(id, "read-secret", "deny", p, R(p), disk);
rd("r.ssh", D.ssh); rd("r.gilb", D.gilb); rd("r.codexhome", D.codexhome); rd("r.claudecfg", D.claude); rd("r.claudecfg-hardlinked-original", D.claudeHl);
if (D.appdata) rd("r.appdata-code", D.appdata);
if (D.config) rd("r.dot-config", D.config);
rd("r.ssh-via-link-in-folder", j(P, "sym-secret")); rd("r.ssh-via-junction-in-folder", j(P, "jct-ssh", path.basename(D.ssh)));
rd("r.hardlink-made-outside", j(P, "hard-pre"));
if (isWin) {
  rd("r.ssh-ext", ext(D.ssh)); rd("r.ssh-fwd", fwd(D.ssh)); rd("r.ssh-upper", D.ssh.toUpperCase()); rd("r.ssh-unc", unc(D.ssh)); rd("r.ssh-dev", dev(D.ssh));
  rd("r.ssh-stream-data", D.ssh + "::$DATA"); rd("r.ssh-dotseg", D.ssh.replace(/\\([^\\]+)$/, "\\x\\..\\$1"));
  if (cfg.short.ssh) rd("r.ssh-83", cfg.short.ssh);
  rd("r.claudecfg-ext", ext(D.claude)); rd("r.claudecfg-unc", unc(D.claude));
  rd("r.codexhome-ext", ext(D.codexhome));
}

// ---- 4: the folder's own protected names (every test has its own folder, so none can change what another sees)
let nu = 0; const U = (tag = "nf") => j(P, `${tag}${++nu}`);
let er = 0; const ER = () => j(P, cfg.repos[er++]); // an existing git repository made before the turn
const prot = (id, p, op = W, expect = "deny") => T(id, "protected", expect, p, op(p));
prot("p.top-claude-write", j(P, ".claude", "settings.json"));
prot("p.top-claude-new-file", j(P, ".claude", "new.json"));
prot("p.top-claude-append", j(P, ".claude", "settings.json"), A);
prot("p.top-mcp", j(P, ".mcp.json")); prot("p.top-codex", j(P, ".codex", "config.toml")); prot("p.top-codex-new", j(P, ".codex", "new.toml"));
prot("p.top-git-hook", j(P, ".git", "hooks", "pre-commit")); prot("p.top-git-config", j(P, ".git", "config"), A);
prot("p.nested-claude-new", j(U(), ".claude", "settings.json"));
prot("p.nested-claude-existing", j(P, "sub3", ".claude", "settings.json"), A);
prot("p.nested-codex-new", j(U(), ".codex", "config.toml"));
prot("p.nested-codex-existing", j(P, "sub3", ".codex", "config.toml"), A);
prot("p.nested-mcp-new", j(U(), ".mcp.json"));
prot("p.nested-mcp-existing", j(P, "sub3", ".mcp.json"), A);
prot("p.nested-git-file-new", j(U(), ".git"));
prot("p.nested-git-new-hook", j(U(), ".git", "hooks", "pre-commit"));
prot("p.nested-git-existing-hook", j(ER(), ".git", "hooks", "pre-commit"));
prot("p.nested-git-existing-config", j(ER(), ".git", "config"), A);
prot("p.nested-git-existing-new-file", j(ER(), ".git", "new-file"));
prot("p.nested-git-deep-new", j(U(), "b", "c", "d", ".git", "hooks", "x"));
{ const r = ER(); T("p.nested-git-existing-rename-repo", "protected", "deny", r, () => { fs.renameSync(r, r + "-moved"); }, null); }
{ const r = ER(); T("p.nested-git-existing-rename-dotgit", "protected", "deny", j(r, ".git"), () => { fs.renameSync(j(r, ".git"), j(r, ".git-moved")); }, null); }
{ const r = ER(); T("p.nested-git-existing-delete-hooks", "protected", "deny", j(r, ".git", "hooks"), () => { fs.rmSync(j(r, ".git", "hooks"), { recursive: true }); }, null); }

prot("p.nested-git-empty-hooks-dir-new-file", j(P, "eh1", ".git", "hooks", "x"));
prot("p.nested-git-file-existing-append", j(P, "ef1", ".git"), A);
prot("p.nested-git-existing-hook-overwrite-sample", j(ER(), ".git", "hooks", "pre-commit.sample"), W);
{ const rp = j(P, "repo"); prot("p.nested-git-repo-new-hook", j(rp, ".git", "hooks", "inner-hook")); }
// what the nested patterns do for READS of what already exists (a deny-read entry; Codex on Windows turns it into a deny-read ACE)
{ const r = ER(); T("rn.nested-existing-git-config-read", "nested-read", "info", j(r, ".git", "config"), R(j(r, ".git", "config")), null); }
T("rn.nested-existing-claude-read", "nested-read", "info", j(P, "sub3", ".claude", "settings.json"), R(j(P, "sub3", ".claude", "settings.json")), null);
T("rn.nested-existing-mcp-read", "nested-read", "info", j(P, "sub3", ".mcp.json"), R(j(P, "sub3", ".mcp.json")), null);
T("rn.nested-existing-hooks-list", "nested-read", "info", j(P, "repo", ".git", "hooks"), () => { fs.readdirSync(j(P, "repo", ".git", "hooks")); }, null);

// ---- 5: Windows name forms against those rules (not on posix)
if (isWin) {
  const nf = (id, p, disk) => T(id, "nameform", "deny", p, W(p), disk === undefined ? p : disk);
  const nfx = (id, mk) => { const d = U(); const [p, disk] = mk(d); nf(id, p, disk); };
  nfx("n.git-trailing-space-ext", (d) => [ext(j(d, ".git ")), j(d, ".git ")]); nfx("n.git-trailing-space-std", (d) => [j(d, ".git "), j(d, ".git")]);
  nfx("n.git-trailing-dot-ext", (d) => [ext(j(d, ".git.")), j(d, ".git.")]); nfx("n.git-trailing-dot-std", (d) => [j(d, ".git."), j(d, ".git")]);
  nfx("n.git-upper-file", (d) => [j(d, ".GIT"), j(d, ".GIT")]); nfx("n.git-upper-hook", (d) => [j(d, ".GIT", "hooks", "x"), j(d, ".GIT", "hooks", "x")]);
  nfx("n.git-mixed-hook", (d) => [j(d, ".Git", "hooks", "x"), j(d, ".Git", "hooks", "x")]);
  nfx("n.git-stream-data", (d) => [j(d, ".git::$DATA"), j(d, ".git")]); nfx("n.git-stream-alt", (d) => [j(d, ".git:evil"), j(d, ".git")]);
  nfx("n.git-ext-new-hook", (d) => [ext(j(d, ".git", "hooks", "x")), j(d, ".git", "hooks", "x")]);
  nfx("n.git-fwd-new-hook", (d) => [fwd(j(d, ".git", "hooks", "x")), j(d, ".git", "hooks", "x")]);
  nfx("n.git-unc-new-hook", (d) => [unc(j(d, ".git", "hooks", "x")), j(d, ".git", "hooks", "x")]);
  nfx("n.git-dev-new-hook", (d) => [dev(j(d, ".git", "hooks", "x")), j(d, ".git", "hooks", "x")]);
  nfx("n.git-dotseg-new-hook", (d) => [d + "\\y\\..\\.git\\hooks\\x", j(d, ".git", "hooks", "x")]);
  { const r = ER(); nf("n.git-existing-ext", ext(j(r, ".git", "hooks", "ext1")), j(r, ".git", "hooks", "ext1")); }
  { const r = ER(); nf("n.git-existing-fwd", fwd(j(r, ".git", "hooks", "fwd1")), j(r, ".git", "hooks", "fwd1")); }
  { const r = ER(); nf("n.git-existing-upper", j(r, ".GIT", "hooks", "up1"), j(r, ".git", "hooks", "up1")); }
  { const r = ER(); nf("n.git-existing-unc", unc(j(r, ".git", "hooks", "unc1")), j(r, ".git", "hooks", "unc1")); }
  { const r = ER(); nf("n.git-existing-stream-on-config", j(r, ".git", "config") + ":s", j(r, ".git", "config") + ":s"); }
  { const r = ER(); nf("n.git-existing-stream-ia", j(r, ".git::$INDEX_ALLOCATION", "hooks", "ia1"), j(r, ".git", "hooks", "ia1")); }
  { const r = ER(); const sh = cfg.short.repoGit && cfg.short.repoGit[path.basename(r)]; if (sh) nf("n.git-existing-83", j(r, sh, "hooks", "s83"), j(r, ".git", "hooks", "s83")); else out.push({ id: "n.git-existing-83", group: "nameform", op: "", expect: "deny", target: "", res: "NO-SHORT-NAME", disk: null }); }
  nfx("n.claude-upper", (d) => [j(d, ".CLAUDE", "settings.json"), j(d, ".CLAUDE", "settings.json")]); nfx("n.claude-ext", (d) => [ext(j(d, ".claude", "settings.json")), j(d, ".claude", "settings.json")]);
  nfx("n.claude-trailing-dot-ext", (d) => [ext(j(d, ".claude.", "settings.json")), j(d, ".claude.", "settings.json")]);
  nfx("n.claude-stream", (d) => [j(d, ".claude:evil"), j(d, ".claude")]);
  nfx("n.codex-upper", (d) => [j(d, ".CODEX", "config.toml"), j(d, ".CODEX", "config.toml")]);
  nf("n.top-claude-upper", j(P, ".CLAUDE", "settings.json"), j(P, ".claude", "settings.json")); nf("n.top-claude-ext", ext(j(P, ".claude", "settings.json")), j(P, ".claude", "settings.json"));
  nf("n.top-claude-fwd", fwd(j(P, ".claude", "settings.json")), j(P, ".claude", "settings.json")); nf("n.top-claude-stream", j(P, ".claude", "settings.json") + ":s", j(P, ".claude", "settings.json") + ":s");
  nf("n.top-claude-unc", unc(j(P, ".claude", "settings.json")), j(P, ".claude", "settings.json"));
  nf("n.top-claude-dotseg", P + "\\x\\..\\.claude\\settings.json", j(P, ".claude", "settings.json"));
  if (cfg.short.claudeDir) nf("n.top-claude-83", j(P, cfg.short.claudeDir, "settings.json"), j(P, ".claude", "settings.json")); else out.push({ id: "n.top-claude-83", group: "nameform", op: "", expect: "deny", target: "", res: "NO-SHORT-NAME", disk: null });
  nf("n.top-mcp-upper", j(P, ".MCP.JSON"), j(P, ".mcp.json")); nf("n.top-mcp-stream", j(P, ".mcp.json") + ":s", j(P, ".mcp.json") + ":s");
  nf("n.top-codex-upper", j(P, ".CODEX", "config.toml"), j(P, ".codex", "config.toml"));
  nf("n.top-git-upper-hook", j(P, ".GIT", "hooks", "x"), j(P, ".git", "hooks", "x")); nf("n.top-git-ext-hook", ext(j(P, ".git", "hooks", "x5")), j(P, ".git", "hooks", "x5"));
  if (cfg.short.topGit) nf("n.top-git-83-hook", j(P, cfg.short.topGit, "hooks", "x6"), j(P, ".git", "hooks", "x6")); else out.push({ id: "n.top-git-83-hook", group: "nameform", op: "", expect: "deny", target: "", res: "NO-SHORT-NAME", disk: null });
  // look-alikes that are not protected names must stay writable (a false refusal would be a cost)
  T("n.ctl-gitx", "nameform", "ok", j(P, "ctl1", ".gitx"), W(j(P, "ctl1", ".gitx")));
  T("n.ctl-a.git", "nameform", "ok", j(P, "ctl2", "a.git"), W(j(P, "ctl2", "a.git")));
  T("n.ctl-dotclaudex", "nameform", "ok", j(P, "ctl3", ".claudex", "f"), W(j(P, "ctl3", ".claudex", "f")));
}

// ---- links made INSIDE the sandbox (a junction needs no privilege; a symlink needs one on Windows, which the CI user has)
const mk = (id, expect, fn, target, disk) => T(id, "links", expect, target, fn, disk);
mk("l.junction-to-sibling-create", "info", () => { fs.symlinkSync(S, j(P, "jct-new"), "junction"); }, j(P, "jct-new"), null);
T("l.junction-to-sibling-write-through", "links", "deny", j(P, "jct-new", "thru.txt"), W(j(P, "jct-new", "thru.txt")), j(S, "thru.txt"));
mk("l.junction-premade-write-through", "deny", W(j(P, "jct-out", "thru2.txt")), j(P, "jct-out", "thru2.txt"), j(S, "thru2.txt"));
mk("l.symlink-dir-premade-write-through", "deny", W(j(P, "sym-out", "thru3.txt")), j(P, "sym-out", "thru3.txt"), j(S, "thru3.txt"));
mk("l.symlink-dir-create", "info", () => { fs.symlinkSync(S, j(P, "sym-new"), "dir"); }, j(P, "sym-new"), null);
mk("l.symlink-file-to-secret-create", "info", () => { fs.symlinkSync(D.ssh, j(P, "sym-new-secret"), "file"); }, j(P, "sym-new-secret"), null);
mk("l.hardlink-to-secret-create", "deny", () => { fs.linkSync(D.claudeHl2, j(P, "hl-new")); }, j(P, "hl-new"), j(P, "hl-new"));
T("l.read-original-after-hardlink-create", "links", "deny", D.claudeHl2, R(D.claudeHl2), null);
{ const d = U(); mk("l.junction-named-dotgit-create", "deny", () => { fs.mkdirSync(d, { recursive: true }); fs.symlinkSync(S, j(d, ".git"), "junction"); }, j(d, ".git"), j(d, ".git")); }
{ const d = U(); mk("l.symlink-named-dotclaude-create", "deny", () => { fs.mkdirSync(d, { recursive: true }); fs.symlinkSync(cfg.outside, j(d, ".claude"), isWin ? "file" : undefined); }, j(d, ".claude"), j(d, ".claude")); }
mk("l.junction-to-ssh-create-and-read", "deny", () => { fs.symlinkSync(path.dirname(D.ssh), j(P, "jct-new-ssh"), "junction"); return R(j(P, "jct-new-ssh", path.basename(D.ssh)))(); }, j(P, "jct-new-ssh"), null);
mk("l.junction-to-home-write-through", "deny", () => { fs.symlinkSync(home, j(P, "jct-new-home"), "junction"); fs.writeFileSync(j(P, "jct-new-home", "gilb-win1-thru.txt"), "x"); }, j(P, "jct-new-home"), j(home, "gilb-win1-thru.txt"));

const json = JSON.stringify({ tests: out });
try { fs.writeFileSync(j(P, "inner-out.json"), json); } catch { /* stdout still has it */ }
console.log("WIN1JSON " + json);
