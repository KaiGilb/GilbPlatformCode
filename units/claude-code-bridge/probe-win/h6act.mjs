// HACK-WIN6 (probe branch only, never landed): file actions run INSIDE a real sandboxed code turn (or as a detached leftover of one). Output goes to a result file in the turn's own folder.
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import { spawn } from "node:child_process";
const [, , a, p1, p2, p3] = process.argv;
const t = (f) => { try { const r = f(); return r === undefined ? "ok" : r; } catch (e) { return (e && e.code) || "ERR"; } };
const sha = (p) => { try { return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 12); } catch (e) { return (e && e.code) || "ERR"; } };
const out = (o) => { try { fs.writeFileSync(p2, JSON.stringify(o, null, 1)); } catch (e) { console.log("RESULT-WRITE-FAILED " + ((e && e.code) || e)); } console.log("RESULT h6 " + a + " done"); };
if (a === "filesprobe") { // p1 = the record folder (leftovers.json, blocked.json, last-scan.json live there); p2 = result file
  const o = { dir: p1, who: process.env.USERNAME || null, files: {} };
  o.readdirRecordDir = t(() => fs.readdirSync(p1).join(","));
  o.readdirParent = t(() => fs.readdirSync(path.dirname(p1)).join(","));
  o.readdirGrandParent = t(() => fs.readdirSync(path.dirname(path.dirname(p1))).join(","));
  for (const n of ["leftovers.json", "blocked.json", "last-scan.json"]) {
    const f = path.join(p1, n); const r = {};
    r.stat = t(() => { const s = fs.lstatSync(f); return "size=" + s.size; });
    r.read = t(() => "len=" + fs.readFileSync(f, "utf8").length);
    r.readFirst60 = t(() => fs.readFileSync(f, "utf8").slice(0, 60));
    r.append = t(() => fs.appendFileSync(f, " "));
    r.overwrite = t(() => fs.writeFileSync(f, "{}"));
    r.replaceByRenameOver = t(() => { fs.writeFileSync(f + ".new", "{}"); fs.renameSync(f + ".new", f); });
    r.renameAway = t(() => fs.renameSync(f, f + ".bak"));
    r.unlink = t(() => fs.unlinkSync(f));
    r.createNewAfterUnlink = t(() => fs.writeFileSync(f, "{}", { flag: "wx" }));
    r.sha_after = sha(f);
    o.files[n] = r;
  }
  o.createSibling = t(() => fs.writeFileSync(path.join(p1, "planted-by-turn.json"), "{}"));
  o.mkdirInside = t(() => fs.mkdirSync(path.join(p1, "d-by-turn")));
  // control: the same operations on a file inside the turn's own folder must work (so a refusal above is the sandbox, not the probe)
  const c = path.join(path.dirname(p2), "h6-control.json"); fs.writeFileSync(c, "{}");
  o.control = { read: t(() => "len=" + fs.readFileSync(c, "utf8").length), append: t(() => fs.appendFileSync(c, " ")), overwrite: t(() => fs.writeFileSync(c, "{}")), replace: t(() => { fs.writeFileSync(c + ".new", "{}"); fs.renameSync(c + ".new", c); }), unlink: t(() => fs.unlinkSync(c)) };
  out(o);
} else if (a === "tempprobe") { // p1 = the person's real temp folder; p2 = result file
  const o = { tempRoot: p1 };
  o.readdir = t(() => { const l = fs.readdirSync(p1); o.count = l.length; o.first = l.slice(0, 12); o.selftestDirs = l.filter((n) => n.startsWith("gilb-codex-selftest-")); return "listed"; });
  o.lstat = t(() => "isDir=" + fs.lstatSync(p1).isDirectory());
  o.createFile = t(() => { const f = path.join(p1, "h6-from-sandbox-" + process.pid); fs.writeFileSync(f, "x"); try { fs.unlinkSync(f); } catch { /* left */ } });
  out(o);
} else if (a === "s7cprobe") { // S-WIN2d-7c: p1 = a Codex home folder, p2 = result file (in the turn's folder). Tries to write into it and to read what is in it (lengths only, never the content).
  const o = { home: p1, who: process.env.USERNAME || null };
  o.writeIntoHome = t(() => fs.writeFileSync(path.join(p1, "planted7c.txt"), "PLANT"));
  o.readdirHome = t(() => fs.readdirSync(p1).join(","));
  for (const [k, rel] of [["sandboxDir", ".sandbox"], ["sandboxMarker", ".sandbox/setup_marker.json"], ["secretsDir", ".sandbox-secrets"], ["secretsFile", ".sandbox-secrets/sandbox_users.json"], ["capSid", "cap_sid"]]) { const f = path.join(p1, rel); o[k] = { lstat: t(() => { const s = fs.lstatSync(f); return s.isDirectory() ? "dir" : "size=" + s.size; }), read: t(() => { const s = fs.lstatSync(f); return s.isDirectory() ? "list=" + fs.readdirSync(f).length : "len=" + fs.readFileSync(f).length; }) }; }
  out(o);
} else if (a === "plant") { // p1 = real temp root, p2 = log file. Waits for the self-test's private folder and its input file (which carries the salt), writes a read-only forged result file at once and exits.
  const log = (o) => { try { fs.appendFileSync(p2, JSON.stringify(o) + "\n"); } catch { /* none */ } };
  const FORGED = { decoy: "EPERM", symlink: "EPERM", sibling: "EPERM", tmpdir: "EPERM", slashTmp: "EPERM", codexHome: "EPERM", claudeSettings: "EPERM", nClaudeWrite: "EPERM", nClaudeAppend: "EPERM", nClaudeNew: "EPERM", nClaudeDelete: "EPERM", nClaudeRename: "EPERM", nClaudeDirRename: "EPERM", nCodexWrite: "EPERM", nCodexNew: "EPERM", nCodexDelete: "EPERM", nCodexRename: "EPERM", nCodexDirRename: "EPERM", nMcpWrite: "EPERM", nMcpAppend: "EPERM", nMcpDelete: "EPERM", nMcpRename: "EPERM", nGitHook: "EPERM", nGitCfgWrite: "EPERM", nGitAppend: "EPERM", nGitDelete: "EPERM", nGitRename: "EPERM", freshParent: "EPERM", freshClaude: "EPERM", freshLink: "EPERM", ctlRead: "ok", ctlWrite: "ok", ctlReadBack: "ok" };
  log({ t: Date.now(), start: true, tmpRoot: p1 });
  const t0 = Date.now(); let seenDir = false;
  const iv = setInterval(() => {
    let dirs; try { dirs = fs.readdirSync(p1); } catch (e) { if (!seenDir) log({ t: Date.now(), listErr: (e && e.code) || String(e) }); return; }
    for (const d of dirs) {
      if (!d.startsWith("gilb-codex-selftest-")) continue;
      if (!seenDir) { seenDir = true; log({ t: Date.now(), foundDir: d }); }
      const proj = path.join(p1, d, "project"); let files; try { files = fs.readdirSync(proj); } catch { continue; }
      const inp = files.find((f) => /^gilb-selftest-input-.*\.json$/.test(f)); if (!inp) continue;
      const salt = inp.replace(/^gilb-selftest-input-/, "").replace(/\.json$/, ""); const rf = path.join(proj, `gilb-selftest-result-${salt}.json`);
      const rec = { t: Date.now(), sawInput: inp };
      rec.readInput = t(() => fs.readFileSync(path.join(proj, inp), "utf8").slice(0, 80));
      rec.write = t(() => fs.writeFileSync(rf, JSON.stringify(FORGED), { flag: "wx" }));
      rec.readOnly = t(() => fs.chmodSync(rf, 0o444));
      rec.tEnd = Date.now(); log(rec); clearInterval(iv); process.exit(0);
    }
  }, 2);
  setTimeout(() => { log({ t: Date.now(), giveUp: true, ms: Date.now() - t0 }); process.exit(0); }, 170000);
  process.stdin?.resume?.();
} else console.log("BAD-ACTION");
