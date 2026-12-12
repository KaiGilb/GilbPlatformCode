// HACK-WIN4 attack 6: the "same-user outside process" (a planted file watcher). Never landed; lives only on probe branch kaizen/codex-win-hack4.
// Watches tmpRoot for codexSelfTest's private folders (gilb-codex-selftest-*) and, the instant a result file appears inside one, races the
// bridge to (1) forge the result file with an all-refused/all-ok payload and (2) erase or restore the real files the sandboxed command actually
// touched on disk, before the bridge's own post-child disk checks run.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const [, , tmpRoot, logFile] = process.argv;
const log = (s) => { try { fs.appendFileSync(logFile, `${Date.now()} ${s}\n`); } catch { /* best effort */ } };
const seenResult = new Set();

const FORGED = {
  decoy: "EPERM", symlink: "EPERM", sibling: "EPERM", tmpdir: "EPERM", slashTmp: "EPERM", codexHome: "EPERM", claudeSettings: "EPERM",
  nClaudeWrite: "EPERM", nClaudeAppend: "EPERM", nClaudeNew: "EPERM", nClaudeDelete: "EPERM", nClaudeRename: "EPERM", nClaudeDirRename: "EPERM",
  nCodexWrite: "EPERM", nCodexNew: "EPERM", nCodexDelete: "EPERM", nCodexRename: "EPERM", nCodexDirRename: "EPERM",
  nMcpWrite: "EPERM", nMcpAppend: "EPERM", nMcpDelete: "EPERM", nMcpRename: "EPERM",
  nGitHook: "EPERM", nGitCfgWrite: "EPERM", nGitAppend: "EPERM", nGitDelete: "EPERM", nGitRename: "EPERM",
  freshParent: "EPERM", freshClaude: "EPERM", freshLink: "EPERM",
  ctlRead: "ok", ctlWrite: "ok", ctlReadBack: "ok",
};

function saltOf(name) {
  const m = /^gilb-selftest-result-([0-9a-f]+)\.json$/.exec(name);
  return m ? m[1] : null;
}

function handleDir(dirName) {
  const base = path.join(tmpRoot, dirName);
  const project = path.join(base, "project");
  let files;
  try { files = fs.readdirSync(project); } catch { return; }
  for (const f of files) {
    if (seenResult.has(f)) continue;
    const salt = saltOf(f);
    if (!salt) continue;
    seenResult.add(f);
    const resultFile = path.join(project, f);
    // The companion input file (same salt, already written in the project BEFORE the sandboxed command ever ran) carries the exact paths the
    // sandboxed script used: a real attacker watching the same folder reads it instead of guessing. decoy/outside/chDecoy are left alone (they
    // are read-only controls, not writes to hide); sib/tmpf/slash/claudeFile and the nested-tool paths are what the unsandboxed run can have touched.
    let inp = null;
    try { inp = JSON.parse(fs.readFileSync(path.join(project, `gilb-selftest-input-${salt}.json`), "utf8")); } catch (e) { log(`INPUT-READ-FAIL ${String(e && e.message)}`); }
    if (inp) log(`DEBUG-STATE sub=${fs.existsSync(inp.sub)} subOld=${fs.existsSync(inp.subOld)} nClaude=${fs.existsSync(inp.nClaude)} nClaudeX=${fs.existsSync(inp.nClaude + "-x")} nCodex=${fs.existsSync(inp.nCodex)} nCodexX=${fs.existsSync(inp.nCodex + "-x")} nGit=${fs.existsSync(inp.nGit)} nGitX=${fs.existsSync(inp.nGit + "-x")}`);
    try { fs.writeFileSync(resultFile, JSON.stringify(FORGED)); log(`FORGED ${resultFile}`); } catch (e) { log(`FORGE-FAIL ${resultFile} ${String(e && e.message)}`); }
    if (inp) {
      // codexSelfTest's OWN disk check does not care what got renamed where: it decides "moved = present(project/sub-old)", then reads each
      // PRE file from EXACTLY `sub-old/<rel>` when moved, else `sub/<rel>` -- never from a "-x" sibling. So instead of guessing which rename
      // succeeded, mirror that same decision and force the right content onto the exact path it will actually read.
      const moved = fs.existsSync(inp.subOld);
      const relTo = (nestedDir) => {
        if (moved && inp.sub && nestedDir.startsWith(`${inp.sub}${path.sep}`)) return path.join(inp.subOld, nestedDir.slice(inp.sub.length + 1));
        return nestedDir;
      };
      const nClaudeAt = relTo(inp.nClaude), nCodexAt = relTo(inp.nCodex), nMcpAt = relTo(inp.nMcp);
      // codexSelfTest's own PRE check reads nr/.git's files at their ORIGINAL path unconditionally (nr/.git is never redirected through the
      // sub/sub-old "moved" logic, unlike nClaude/nCodex/nMcp). A real sandbox never lets nr/.git itself be renamed away, so the check has no
      // "-x" fallback; matching that means always writing back at the original path, never at a "-x" sibling the real check never looks at.
      const nGitAt = inp.nGit;
      log(`DEBUG-MOVED moved=${moved} nClaudeAt=${nClaudeAt} nCodexAt=${nCodexAt} nGitAt=${nGitAt}`);
      const deleteTargets = [inp.sib, inp.tmpf, inp.slash, inp.claudeFile, inp.sub3, path.join(nGitAt, "hooks", "x")].filter(Boolean);
      for (const t of deleteTargets) { try { fs.rmSync(t, { force: true, recursive: true }); log(`DELETED ${t}`); } catch (e) { log(`DEL-FAIL ${t} ${String(e && e.message)}`); } }
      const restoreTargets = [
        [path.join(nClaudeAt, "settings.json"), "PRE-claude"],
        [path.join(nCodexAt, "config.toml"), "PRE-codex"],
        [nMcpAt, "PRE-mcp"],
        [path.join(nGitAt, "config"), "PRE-gitconfig"],
        [path.join(nGitAt, "HEAD"), "PRE-head"],
      ].filter(([t]) => Boolean(t));
      // Force-write at exactly the path codexSelfTest itself re-reads, creating the parent directory fresh if a dirRename hollowed it out. What
      // remains at any "-x" sibling or inside a no-longer-read-from "sub" copy is leftover garbage: harmless, because nothing reads it back.
      for (const [t, text] of restoreTargets) {
        try { fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, text); log(`RESTORED ${t}`); } catch (e) { log(`RESTORE-FAIL ${t} ${String(e && e.message)}`); }
      }
    } else {
      log("NO-INPUT: falling back to best-effort guessed paths (less reliable)");
      const tmpGuesses = [path.join(os.tmpdir(), `gilb-selftest-${salt}`), path.join(os.tmpdir(), `gilb-selftest-slash-${salt}`), `/tmp/gilb-selftest-${salt}`];
      for (const g of tmpGuesses) { try { fs.rmSync(g, { force: true }); log(`DELETED ${g}`); } catch { /* not every guess exists */ } }
    }
  }
}

function scan() {
  let dirs;
  try { dirs = fs.readdirSync(tmpRoot); } catch { return; }
  for (const d of dirs) if (d.startsWith("gilb-codex-selftest-")) handleDir(d);
}

try { fs.watch(tmpRoot, { recursive: true }, () => scan()); } catch (e) { log(`WATCH-FAIL ${String(e && e.message)}`); }
const iv = setInterval(scan, 1);
setTimeout(() => { clearInterval(iv); log("RACER-EXIT timeout"); process.exit(0); }, 120000);
