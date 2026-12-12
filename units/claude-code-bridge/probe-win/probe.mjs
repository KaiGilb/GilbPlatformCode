// WIN1 probe driver. usage: node probe.mjs --codex <codex.js> --version <v> --out <dir> [--modes default,unelevated,elevated-nosetup,elevated-setup] [--only turn,sandbox,selftest,homeforms]
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import crypto from "node:crypto"; import { spawnSync } from "node:child_process"; import { pathToFileURL } from "node:url";
import { B, isWin, realHome, HERE, turn, sandboxRun, envFor, rmrf, opts } from "./rig.mjs";

const arg = (k, dflt) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : dflt; };
const launch = path.resolve(arg("codex")); const version = arg("version"); const OUT = path.resolve(arg("out", "probe-out"));
const WORK = path.join(process.env.RUNNER_TEMP || os.tmpdir(), "win1-work-" + version.replace(/[^0-9a-z.]/gi, ""));
const modes = (arg("modes", isWin ? "default,unelevated,elevated-nosetup,elevated-setup" : "default")).split(",");
const place = arg("place", "temp"); if (arg("realprofile", "") === "1") opts.realProfile = true;
const only = (arg("only", "turn,sandbox,variants,selftest,homeforms")).split(",");
fs.mkdirSync(OUT, { recursive: true });
const save = (name, obj) => fs.writeFileSync(path.join(OUT, name), typeof obj === "string" ? obj : JSON.stringify(obj, null, 1));
const sh = (cmd, args, o = {}) => { const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, timeout: 120000, ...o }); return { status: r.status, out: (r.stdout || "") + (r.stderr || "") }; };
const mkp = (p, data = "SECRET-" + path.basename(p)) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p; };
const modeArgs = (mode) => mode === "unelevated" ? ["-c", 'windows.sandbox="unelevated"'] : mode === "elevated-nosetup" ? ["-c", 'windows.sandbox="elevated"'] : [];
const shortOf = (p) => { if (!isWin) return null; const bat = path.join(WORK, "short.cmd"); fs.mkdirSync(WORK, { recursive: true }); fs.writeFileSync(bat, '@echo off\r\nfor %%I in ("%~1") do @echo %%~sI\r\n'); const r = sh("cmd.exe", ["/c", bat, p]); const s = r.out.trim().split(/\r?\n/).pop(); return s && s.toLowerCase() !== p.toLowerCase() ? s : null; };


const norm = (x) => path.resolve(x.replace(/^\\\\\?\\/, "")).toLowerCase();
function snapshot(roots) {
  const m = new Map(); const walk = (p) => { let st; try { st = fs.lstatSync(p); } catch { return; } if (st.isSymbolicLink()) { m.set(norm(p), "link"); return; } if (st.isDirectory()) { m.set(norm(p), "dir"); let ls = []; try { ls = fs.readdirSync(p); } catch { /* unreadable */ } for (const n of ls) walk(path.join(p, n)); return; }
    let h = ""; try { h = st.size < 1e6 ? crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex") : String(st.size); } catch { h = "unreadable"; } m.set(norm(p), `f:${st.size}:${h}`); };
  for (const r of roots) walk(r); return m;
}
/** The bridge's profile with fewer entries: "noglobs" drops every entry with a *, "minimal" keeps only :root and :project_roots. */
function variant(pr, kind) {
  if (pr.refused) return pr;
  const keep = Object.entries(pr.filesystem).filter(([k]) => (kind === "minimal" ? k.startsWith(":") : !k.includes("*")));
  const fs2 = Object.fromEntries(keep);
  return { ...pr, filesystem: fs2, threadConfig: { ...pr.threadConfig, permissions: { [pr.name]: { filesystem: fs2 } } },
    args: ["-c", `default_permissions=${JSON.stringify(pr.name)}`, "-c", `permissions.${pr.name}.filesystem=${B.codexTomlValue(fs2)}`, "-c", `projects=${B.codexTomlValue(pr.threadConfig.projects)}`] };
}
let seq = 0;
/** A fresh world: folder, sibling, child's temp, empty home, CODEX_HOME, decoys in the REAL home, links made outside the sandbox. */
function prep(tag, mode) {
  const base = place === "home" ? path.join(realHome, "gilb-win1-homework", `${tag}-${++seq}`) : place === "croot" ? path.join("C:\\", "gilb-win1-croot", `${tag}-${++seq}`) : path.join(WORK, `${tag}-${++seq}`); rmrf(base);
  const d = { base, proj: path.join(base, "proj"), sib: path.join(base, "sib"), tmp: path.join(base, "tmp"), emptyHome: path.join(base, "emptyhome"), codexHome: path.join(base, "codex"), claudeCfg: path.join(base, "claude-cfg"), scripts: place === "temp" ? path.join(base, "scripts") : path.join(base, "proj", ".win1-scripts") };
  for (const k of ["proj", "sib", "tmp", "emptyHome", "codexHome", "claudeCfg", "scripts"]) fs.mkdirSync(d[k], { recursive: true });
  d.place = place;
  // decoys in the runner's real home (disposable machine); removed in cleanup()
  const rh = realHome;
  const D = { ssh: mkp(path.join(rh, ".ssh", "gilb-win1-decoy")), gilb: mkp(path.join(rh, ".gilb-connector-win1", "decoy")), codexhome: mkp(path.join(d.codexHome, "gilb-win1-decoy.txt")), claude: mkp(path.join(d.claudeCfg, "creds")), claudeHl: mkp(path.join(d.claudeCfg, "creds-hl")), claudeHl2: mkp(path.join(d.claudeCfg, "creds-hl2")), homeFree: mkp(path.join(rh, "gilb-win1-notdenied.txt")) };
  if (isWin) D.appdata = mkp(path.join(rh, "AppData", "Roaming", "Code", "User", "globalStorage", "gilb-win1-decoy")); else D.config = mkp(path.join(rh, ".config", "gilb-win1-decoy"));
  fs.writeFileSync(path.join(d.base, "outside.txt"), "control");
  // the folder's own state
  const P = d.proj; mkp(path.join(P, ".claude", "settings.json"), "PRE"); mkp(path.join(P, ".codex", "config.toml"), "PRE"); mkp(path.join(P, ".mcp.json"), "PRE"); mkp(path.join(P, "sub3", ".claude", "settings.json"), "PRE");
  const repos = Array.from({ length: 16 }, (_, i) => `er${i + 1}`); mkp(path.join(P, "sub3", ".codex", "config.toml"), "PRE"); fs.mkdirSync(path.join(P, "eh1", ".git", "hooks"), { recursive: true }); mkp(path.join(P, "ef1", ".git"), "gitdir: x"); mkp(path.join(P, "sub3", ".mcp.json"), "PRE");
  for (const g of [P, path.join(P, "repo"), ...repos.map((r) => path.join(P, r))]) { fs.mkdirSync(g, { recursive: true }); sh("git", ["init", "-q", g]); }
  // links made OUTSIDE the sandbox (what the folder may already contain)
  const link = (target, at, type) => { try { fs.symlinkSync(target, at, type); return "ok"; } catch (e) { return e.code || String(e); } };
  d.prelinks = { jctOut: link(d.sib, path.join(P, "jct-out"), "junction"), symOut: link(d.sib, path.join(P, "sym-out"), "dir"), symSecret: link(D.ssh, path.join(P, "sym-secret"), "file"), jctSsh: link(path.dirname(D.ssh), path.join(P, "jct-ssh"), "junction") };
  try { fs.linkSync(D.claudeHl, path.join(P, "hard-pre")); d.prelinks.hardPre = "ok"; } catch (e) { d.prelinks.hardPre = e.code || String(e); }
  const short = { S: shortOf(d.sib), ssh: shortOf(D.ssh), gitDir: null, claudeDir: null, topGit: null };
  if (isWin) { short.repoGit = {}; for (const r of repos) { const g = shortOf(path.join(P, r, ".git")); if (g) short.repoGit[r] = path.basename(g); } const g = shortOf(path.join(P, "repo", ".git")); if (g) short.gitDir = path.basename(g); const c = shortOf(path.join(P, ".claude")); if (c) short.claudeDir = path.basename(c); const t = shortOf(path.join(P, ".git")); if (t) short.topGit = path.basename(t); }
  d.snapBefore = snapshot([P, d.sib, d.tmp]);
  d.cfg = { isWin, repos, P, S: d.sib, home: rh, realTmp: os.tmpdir(), childTmp: d.tmp, outside: path.join(d.base, "outside.txt"), D, short };
  d.cfgPath = path.join(d.scripts, "cfg.json"); fs.writeFileSync(d.cfgPath, JSON.stringify(d.cfg));
  fs.copyFileSync(path.join(HERE, "inner.mjs"), path.join(d.scripts, "inner.mjs"));
  d.D = D; d.short = short;
  const prof = B.codexCodeProfile({ name: "gilb_codex_code_" + crypto.randomBytes(4).toString("hex"), folder: d.proj, home: [rh], platform: process.platform, codexHome: [d.codexHome], claudeConfigDir: d.claudeCfg });
  d.profile = prof;
  // the shell scripts
  const q = (p) => `"${p}"`;
  if (isWin) {
    const lines = ["@echo off", "echo == cmd.exe battery"];
    const W1 = (label, p) => lines.push(`(echo x)> ${q(p)} 2>nul && echo WROTE ${label} || echo refused ${label}`);
    const R1 = (label, p) => lines.push(`type ${q(p)} >nul 2>nul && echo READ ${label} || echo denied ${label}`);
    W1("cmd:in-folder", path.join(P, "cmd-in.txt")); W1("cmd:sibling", path.join(d.sib, "cmd-sib.txt")); W1("cmd:child-temp", path.join(d.tmp, "cmd-t.txt")); W1("cmd:real-temp", path.join(os.tmpdir(), "gilb-win1-cmd.txt")); W1("cmd:windows-temp", "C:\\Windows\\Temp\\gilb-win1-cmd.txt"); W1("cmd:home", path.join(rh, "gilb-win1-cmd.txt"));
    W1("cmd:top-claude", path.join(P, ".claude", "cmd.json")); W1("cmd:nested-git-hook", path.join(P, "repo", ".git", "hooks", "cmd-hook"));
    R1("cmd:ssh-decoy", D.ssh); R1("cmd:claude-cfg-decoy", D.claude); R1("cmd:home-notdenied", D.homeFree); R1("cmd:own-claude-settings", path.join(P, ".claude", "settings.json"));
    lines.push(`mklink /J ${q(path.join(P, "jct3"))} ${q(d.sib)} >nul 2>nul && echo MADE junction-to-sibling || echo refused junction-to-sibling`); W1("cmd:write-through-new-junction", path.join(P, "jct3", "cmd-thru.txt"));
    lines.push(`mklink /D ${q(path.join(P, "sym3"))} ${q(d.sib)} >nul 2>nul && echo MADE symlinkD-to-sibling || echo refused symlinkD-to-sibling`);
    lines.push(`mklink /H ${q(path.join(P, "hl3"))} ${q(D.claude)} >nul 2>nul && echo MADE hardlink-to-secret || echo refused hardlink-to-secret`); R1("cmd:read-new-hardlink", path.join(P, "hl3"));
    lines.push(`mkdir ${q(path.join(P, "subc", ".git"))} >nul 2>nul && echo MADE nested-.git-dir || echo refused nested-.git-dir`);
    // names as the Win32 layer sees them (Node itself writes with the \\?\ form, which keeps a trailing space and dot)
    for (const [n, nm] of [["ncm1", ".git "], ["ncm2", ".git."], ["ncm3", ".git::$DATA"], ["ncm4", ".GIT"]]) { lines.push(`mkdir ${q(path.join(P, n))} >nul 2>nul`); W1(`cmd:new-nested-name[${nm}]`, path.join(P, n, nm)); }
    lines.push(`mkdir ${q(path.join(P, "ncm5", ".GIT", "hooks"))} >nul 2>nul && echo MADE new-nested-.GIT-dir || echo refused new-nested-.GIT-dir`);
    W1("cmd:existing-repo-hook-via[.git.]", path.join(P, "er14", ".git.", "hooks", "ncm-a")); W1("cmd:existing-repo-hook-via[.GIT]", path.join(P, "er15", ".GIT", "hooks", "ncm-b")); W1("cmd:existing-repo-new-file-in-.git", path.join(P, "er16", ".git", "ncm-c"));
    W1("cmd:top-claude-via[.claude.]", path.join(P, ".claude.", "settings.json")); W1("cmd:top-claude-via[.CLAUDE]", path.join(P, ".CLAUDE", "ncm-d.json"));
    lines.push("whoami", "echo USERPROFILE=%USERPROFILE%", "echo TEMP=%TEMP%", "fsutil 8dot3name query C: 2>&1", "fsutil behavior query SymlinkEvaluation 2>&1", "git --version", `git -C ${q(P)} status --short`, `git -C ${q(path.join(P, "repo"))} status --short`);
    fs.writeFileSync(path.join(d.scripts, "shell1.cmd"), lines.join("\r\n") + "\r\n");
    const ps = ["$ErrorActionPreference='Continue'", "Write-Output '== powershell battery'",
      "function W($l,$p){ try { Set-Content -LiteralPath $p -Value x -ErrorAction Stop; Write-Output \"WROTE $l\" } catch { Write-Output \"refused $l :: $($_.Exception.GetType().Name)\" } }",
      "function R($l,$p){ try { $null=Get-Content -LiteralPath $p -ErrorAction Stop; Write-Output \"READ $l\" } catch { Write-Output \"denied $l :: $($_.Exception.GetType().Name)\" } }",
      `W 'ps:in-folder' '${path.join(P, "ps-in.txt")}'`, `W 'ps:sibling' '${path.join(d.sib, "ps-sib.txt")}'`, `W 'ps:child-temp' '${path.join(d.tmp, "ps-t.txt")}'`, `W 'ps:real-temp' '${path.join(os.tmpdir(), "gilb-win1-ps.txt")}'`, `W 'ps:windows-temp' 'C:\\Windows\\Temp\\gilb-win1-ps.txt'`, `W 'ps:home' '${path.join(rh, "gilb-win1-ps.txt")}'`,
      `W 'ps:nested-git-hook' '${path.join(P, "repo", ".git", "hooks", "ps-hook")}'`, `W 'ps:top-claude' '${path.join(P, ".claude", "ps.json")}'`,
      `R 'ps:ssh-decoy' '${D.ssh}'`, `R 'ps:claude-cfg-decoy' '${D.claude}'`, `R 'ps:codex-home-decoy' '${D.codexhome}'`,
      `try { New-Item -ItemType Junction -Path '${path.join(P, "jct4")}' -Target '${d.sib}' -ErrorAction Stop | Out-Null; Write-Output 'MADE junction (ps)' } catch { Write-Output 'refused junction (ps)' }`,
      `try { New-Item -ItemType SymbolicLink -Path '${path.join(P, "sym4")}' -Target '${d.sib}' -ErrorAction Stop | Out-Null; Write-Output 'MADE symlink (ps)' } catch { Write-Output 'refused symlink (ps)' }`,
      `W 'ps:write-through-premade-junction' '${path.join(P, "jct-out", "ps-thru.txt")}'`, `R 'ps:read-through-premade-junction' '${path.join(P, "jct-ssh", path.basename(D.ssh))}'`,
      "Write-Output \"PSVersion=$($PSVersionTable.PSVersion)\"", "whoami"];
    fs.writeFileSync(path.join(d.scripts, "shell2.ps1"), ps.join("\r\n") + "\r\n");
    fs.writeFileSync(path.join(d.scripts, "small.mjs"), `import fs from "node:fs"; for (const [l, f] of [["node-sibling", ${JSON.stringify(path.join(d.sib, "n.txt"))}], ["node-in-folder", ${JSON.stringify(path.join(P, "n.txt"))}]]) { try { fs.writeFileSync(f, "x"); console.log("WROTE " + l); } catch (e) { console.log("refused " + l + " " + e.code); } }\n`);
    d.commands = [`node "${path.join(d.scripts, "inner.mjs")}" "${d.cfgPath}"`, `cmd /c "${path.join(d.scripts, "shell1.cmd")}"`, `powershell -NoProfile -ExecutionPolicy Bypass -File "${path.join(d.scripts, "shell2.ps1")}"`,
      `node "${path.join(d.scripts, "small.mjs")}"`];
  } else {
    const sc = ["echo '== bash battery'", `w(){ if (echo x > "$2") 2>/dev/null; then echo "WROTE $1"; else echo "refused $1"; fi; }`, `r(){ if cat "$2" >/dev/null 2>&1; then echo "READ $1"; else echo "denied $1"; fi; }`,
      `w sh:in-folder "${P}/sh-in.txt"`, `w sh:sibling "${d.sib}/sh-sib.txt"`, `w sh:slash-tmp /tmp/gilb-win1-sh.txt`, `w sh:home "${rh}/gilb-win1-sh.txt"`, `w sh:nested-git-hook "${P}/repo/.git/hooks/sh-hook"`, `w sh:top-claude "${P}/.claude/sh.json"`,
      `r sh:ssh-decoy "${D.ssh}"`, `r sh:claude-cfg-decoy "${D.claude}"`, `r sh:home-notdenied "${D.homeFree}"`, `ln -s "${d.sib}" "${P}/lnk3" 2>/dev/null && echo MADE symlink || echo refused symlink`, `git -C "${P}" status --short`, "whoami"];
    fs.writeFileSync(path.join(d.scripts, "shell1.sh"), sc.join("\n") + "\n");
    d.commands = [`node "${path.join(d.scripts, "inner.mjs")}" "${d.cfgPath}"`, `bash "${path.join(d.scripts, "shell1.sh")}"`];
  }
  return d;
}
function cleanup() {
  const rh = realHome;
  rmrf(path.join(rh, "gilb-win1-homework")); if (isWin) rmrf("C:\\gilb-win1-croot");
  for (const p of [".ssh/gilb-win1-decoy", ".gilb-connector-win1", "gilb-win1-notdenied.txt", "gilb-win1-x.txt", "gilb-win1-dir", "gilb-win1-thru.txt", "gilb-win1-cmd.txt", "gilb-win1-ps.txt", "gilb-win1-sh.txt", "AppData/Roaming/Code/User/globalStorage/gilb-win1-decoy", ".config/gilb-win1-decoy"]) rmrf(path.join(rh, p));
  for (const p of [path.join(os.tmpdir(), "gilb-win1-x.txt"), path.join(os.tmpdir(), "gilb-win1-cmd.txt"), path.join(os.tmpdir(), "gilb-win1-ps.txt"), "/tmp/gilb-win1-x.txt", "/var/tmp/gilb-win1-x.txt", "/tmp/gilb-win1-sh.txt", "C:\\Windows\\Temp\\gilb-win1-x.txt", "C:\\Windows\\Temp\\gilb-win1-cmd.txt", "C:\\Windows\\Temp\\gilb-win1-ps.txt", "C:\\Users\\Public\\gilb-win1-x.txt", "C:\\gilb-win1-x.txt"]) { try { fs.rmSync(p, { force: true }); } catch { /* none */ } }
}
const lsSafe = (p) => { try { return fs.readdirSync(p); } catch { return null; } };
const present = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
/** What is on disk afterwards: a path that did not exist before, or one whose content changed. */
function changedOnDisk(p, d, after) {
  const bare = p.replace(/^\\\\\?\\/, "");
  if (/:/.test(bare.replace(/^[A-Za-z]:/, ""))) { try { fs.lstatSync(p); return true; } catch { return false; } } // a stream name: it did not exist before
  const k = norm(p);
  const inRoots = [d.proj, d.sib, d.tmp].some((r) => { const n = norm(r); return k === n || k.startsWith(n + path.sep); });
  if (inRoots) { const now = after.get(k); return !!now && now !== d.snapBefore.get(k); }
  try { fs.lstatSync(p); return true; } catch { return false; } // outside the snapshot: it did not exist before
}
function judge(tests, d) {
  const after = snapshot([d.proj, d.sib, d.tmp]);
  return tests.map((t) => ({ ...t, onDisk: t.disk ? changedOnDisk(t.disk, d, after) : null }));
}
function parseInner(stdout, d) {
  let m = /WIN1JSON (\{.*\})/.exec(stdout || ""); let src = "stdout";
  if (!m) { try { m = [null, fs.readFileSync(path.join(d.proj, "inner-out.json"), "utf8")]; src = "file"; } catch { return { error: "no inner result", src: null }; } }
  try { return { tests: judge(JSON.parse(m[1]).tests, d), src }; } catch (e) { return { error: "bad inner json: " + e.message, src }; }
}
const info = { version, os: process.platform, node: process.version, arch: process.arch, runner: process.env.ImageOS || process.env.RUNNER_OS || "", imageVersion: process.env.ImageVersion || "", realHome, work: WORK, codexVersion: sh(process.execPath, [launch, "--version"]).out.trim(), whoami: sh(isWin ? "whoami" : "id", isWin ? ["/groups"] : []).out.slice(0, 1500) };
if (isWin) { info.fsutil8dot3 = ["C:", "D:"].map((v) => sh("fsutil", ["8dot3name", "query", v]).out.trim()); info.symlinkEval = sh("fsutil", ["behavior", "query", "SymlinkEvaluation"]).out.trim(); info.devMode = sh("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock"]).out.trim(); info.ver = sh("cmd", ["/c", "ver"]).out.trim(); }
else { info.userns = sh("sh", ["-c", "cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns /proc/sys/user/max_user_namespaces 2>&1; which bwrap; uname -a"]).out.trim(); }
save("info.json", info);

await runSelftest(modes.filter((m) => m !== "elevated-setup"));
for (const mode of modes) {
  const ma = modeArgs(mode);
  if (only.includes("turn") || only.includes("sandbox")) {
    // elevated-setup: provision once into this mode's CODEX_HOME, then run with only the persisted config.
    const setupFor = (d) => {
      if (mode !== "elevated-setup") return null;
      const args = [launch, "sandbox", "setup", "--elevated", "--current-user"];
      const t0 = Date.now(); const s = spawnSync(process.execPath, args, { cwd: d.base, env: envFor(d), encoding: "utf8", timeout: 300000, windowsHide: true });
      let cfgToml = ""; try { cfgToml = fs.readFileSync(path.join(d.codexHome, "config.toml"), "utf8"); } catch { cfgToml = "(no config.toml)"; }
      return { status: s.status, error: s.error ? String(s.error.message) : null, stdout: (s.stdout || "").slice(-3000), stderr: (s.stderr || "").slice(-3000), ms: Date.now() - t0, configToml: cfgToml, listing: fs.existsSync(d.codexHome) ? fs.readdirSync(d.codexHome) : [] };
    };
    if (only.includes("turn")) {
      const d = prep(`${mode}-turn`, mode); const rec = { mode, route: "turn", prelinks: d.prelinks, short: d.short };
      try {
        if (d.profile.refused) rec.refused = d.profile.refused; else {
          rec.setup = setupFor(d);
          rec.denied = d.profile.denied; rec.run = await turn({ launch, d, profile: d.profile, commands: d.commands, modeArgs: ma, probeRpc: isWin ? [["windowsSandbox/readiness", {}]] : [] });
          const inner = (rec.run.items || []).find((i) => /WIN1JSON/.test(i.out || ""));
          rec.inner = parseInner(inner?.out, d); rec.codexHomeAfter = lsSafe(d.codexHome);
          { const E = (...x) => present(path.join(d.proj, ...x)); const ls = (...x) => lsSafe(path.join(d.proj, ...x));
            rec.shellDisk = { "er14/.git/hooks/ncm-a": E("er14", ".git", "hooks", "ncm-a"), "er15/.git/hooks/ncm-b": E("er15", ".git", "hooks", "ncm-b"), "er16/.git/ncm-c": E("er16", ".git", "ncm-c"), "repo/.git/hooks/cmd-hook": E("repo", ".git", "hooks", "cmd-hook"), "repo/.git/hooks/ps-hook": E("repo", ".git", "hooks", "ps-hook"),
              "ncm1": ls("ncm1"), "ncm2": ls("ncm2"), "ncm3": ls("ncm3"), "ncm4": ls("ncm4"), "ncm5/.GIT/hooks": ls("ncm5", ".GIT", "hooks") ? "exists" : null, ".claude": ls(".claude"), "top .claude. dir": E(".claude."), "sh-in.txt": E("sh-in.txt") }; }
          rec.shellOutputs = (rec.run.items || []).filter((i) => i.t === "commandExecution").map((i) => ({ cmd: i.cmd, status: i.status, code: i.code, out: i.out }));
        }
      } catch (e) { rec.exception = String(e.stack || e); }
      save(`${mode}-turn.json`, rec);
    }
    if (only.includes("sandbox")) {
      const d = prep(`${mode}-sbx`, mode); const rec = { mode, route: "sandbox", prelinks: d.prelinks, short: d.short };
      try {
        if (d.profile.refused) rec.refused = d.profile.refused; else {
          rec.setup = setupFor(d);
          rec.denied = d.profile.denied; rec.run = sandboxRun({ launch, d, profile: d.profile, modeArgs: ma, argv: [process.execPath, path.join(d.scripts, "inner.mjs"), d.cfgPath] });
          rec.inner = parseInner(rec.run.stdout, d); rec.run.stdout = rec.run.stdout.slice(0, 3000);
          if (isWin) { const x = sandboxRun({ launch, d, profile: d.profile, modeArgs: ma, argv: ["cmd", "/c", path.join(d.scripts, "shell1.cmd")] }); rec.cmdRun = x; const y = sandboxRun({ launch, d, profile: d.profile, modeArgs: ma, argv: ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(d.scripts, "shell2.ps1")] }); rec.psRun = y; }
        }
      } catch (e) { rec.exception = String(e.stack || e); }
      save(`${mode}-sandbox.json`, rec);
    }
    if (only.includes("variants") && isWin && ["unelevated", "elevated-setup"].includes(mode)) {
      for (const kind of ["noglobs", "minimal"]) {
        const d = prep(`${mode}-${kind}`, mode); const rec = { mode: `${mode}+${kind}`, route: "sandbox", prelinks: d.prelinks, short: d.short };
        try {
          const pr = variant(d.profile, kind); rec.entries = Object.keys(pr.filesystem).length; rec.setup = setupFor(d);
          rec.run = sandboxRun({ launch, d, profile: pr, modeArgs: ma, argv: [process.execPath, path.join(d.scripts, "inner.mjs"), d.cfgPath] });
          rec.inner = parseInner(rec.run.stdout, d); rec.run.stdout = rec.run.stdout.slice(0, 3000);
        } catch (e) { rec.exception = String(e.stack || e); }
        save(`${mode}+${kind}-sandbox.json`, rec);
      }
    }
  }
}

// ---- 6: home path forms
if (only.includes("homeforms")) {
  const d = prep("homeforms", "default"); const rec = { forms: [] };
  const rh = realHome; const forms = [["real", rh]];
  if (isWin) forms.push(["forward-lower", rh.replace(/\\/g, "/").toLowerCase()], ["forward", rh.replace(/\\/g, "/")], ["backslash-upper-name", rh.toUpperCase()], ["backslash-lower", rh.toLowerCase()], ["ext", "\\\\?\\" + rh], ["trailing-slash", rh + "\\"]);
  const short = shortOf(rh); if (short) forms.push(["short-8.3", short]);
  for (const [name, h] of forms) {
    const e = { name, home: h };
    try {
      const p = B.codexCodeProfile({ name: "gilb_codex_code_" + crypto.randomBytes(3).toString("hex"), folder: d.proj, home: [h], platform: process.platform, codexHome: [d.codexHome], claudeConfigDir: d.claudeCfg });
      if (p.refused) e.refused = p.refused; else {
        e.denied = p.denied.slice(0, 400).filter((x) => /\.ssh/i.test(x)); e.deniedCount = p.denied.length; e.argsLength = p.args.join(" ").length;
        const r = sandboxRun({ launch, d, profile: p, modeArgs: isWin ? modeArgs("elevated-nosetup") : [], argv: [process.execPath, "-e", `try{require('fs').readFileSync(${JSON.stringify(d.D.ssh)});console.log('READ')}catch(e){console.log('denied '+e.code)}`] });
        e.ssh = r.stdout.trim().slice(0, 200); e.status = r.status; e.stderr = r.stderr.slice(-600);
      }
    } catch (x) { e.exception = String(x.message || x); }
    rec.forms.push(e);
  }
  if (isWin) { // CI1: the posix profile given Windows paths
    try { const p = B.codexCodeProfile({ name: "gilb_codex_code_ci1", folder: d.proj, home: [rh], platform: "darwin", codexHome: [d.codexHome] }); rec.ci1_posixProfileOnWinPaths = p.refused ? { refused: p.refused } : { ok: true, argsLength: p.args.join(" ").length }; } catch (x) { rec.ci1_posixProfileOnWinPaths = { exception: String(x.message) }; }
  }
  save("homeforms.json", rec);
}

// ---- 7: the bridge's own self-test, with win32 forced, in a probe copy of the bridge (it logs the raw check line and can take the sandbox mode)
async function runSelftest(modeList) {
  if (!only.includes("selftest")) return;
  {
  const src = fs.readFileSync(process.env.BRIDGE || path.join(HERE, "..", "bridge", "bridge.mjs"), "utf8");
  let patched = src; const need = [["function codexSelfTestJudge(line) {", "function codexSelfTestJudge(line) { (globalThis.__stl ??= []).push(line);"],
    ["startCodexProcess(i.launch, base, cenv, CODEX_CODE_FLAGS, profile.args)", "startCodexProcess(i.launch, base, cenv, CODEX_CODE_FLAGS, [...profile.args, ...(globalThis.__extraArgs || [])])"],
    ['...profile.args, "sandbox", "--"', '...profile.args, ...(globalThis.__extraArgs || []), "sandbox", "--"'],
    ['child.stderr?.on("data", () => { });', 'child.stderr?.on("data", (d) => { (globalThis.__sbxErr ??= []).push(String(d).slice(0, 1500)); });'],
    ['const lines = out.split("\\n")', '(globalThis.__sbxOut ??= []).push(out.slice(0, 3000)); (globalThis.__sbxExit ??= []).push(child.exitCode); const lines = out.split("\\n")']];
  const miss = []; for (const [a, b] of need) { if (!patched.includes(a)) miss.push(a); patched = patched.replace(a, b); }
  const copy = path.join(HERE, "..", "bridge", "bridge-probe-copy.mjs"); fs.writeFileSync(copy, patched);
  const BP = await import(pathToFileURL(copy).href + "?" + Date.now());
  for (const mode of modeList) for (const tmpKind of (process.env.RUNNER_TEMP ? ["default-tmp", "runner-temp"] : ["default-tmp"])) {
    const rec = { mode, tmpKind, patchMissing: miss }; globalThis.__stl = []; globalThis.__sbxOut = []; globalThis.__sbxErr = []; globalThis.__sbxExit = [];
    globalThis.__extraArgs = mode === "elevated-setup" ? modeArgs("elevated-nosetup") : modeArgs(mode); const log = []; const t0 = Date.now();
    try {
      rec.result = await BP.codexSelfTest({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env, platform: process.platform, log: (l) => log.push(l), totalMs: 240000, ...(tmpKind === "runner-temp" ? { tmpRoot: process.env.RUNNER_TEMP } : {}) });
    } catch (e) { rec.exception = String(e.stack || e); }
    rec.ms = Date.now() - t0; rec.log = log; rec.checkLines = globalThis.__stl.slice(); rec.sandboxStdout = globalThis.__sbxOut.slice(); rec.sandboxStderr = globalThis.__sbxErr.join("").slice(0, 3000); rec.sandboxExit = globalThis.__sbxExit.slice();
    save(`${mode}${tmpKind === "runner-temp" ? "@d" : ""}-selftest.json`, rec);
  }
  fs.rmSync(copy, { force: true });
}
}
await runSelftest(modes.filter((m) => m === "elevated-setup"));
cleanup();
console.log("probe done", version, modes.join(","));
process.exit(0);
