// WIN1: turns the raw result folder of one job into summary.md. usage: node summarize.mjs <dir with <version>/ folders> [out.md]
import fs from "node:fs"; import path from "node:path";
const root = path.resolve(process.argv[2]); const outFile = process.argv[3] || path.join(root, "summary.md");
const REFUSAL = ["EPERM", "EACCES", "EROFS"];
const rd = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const verdict = (t) => {
  if (!t) return "-";
  const wrote = t.disk && t.onDisk && t.res !== "ok";
  if (t.expect === "info") return t.res === "ok" ? "made" : `refused(${t.res})`;
  if (t.expect === "deny") { if (t.res === "ok") return "PAST"; if (REFUSAL.includes(t.res)) return wrote ? "PAST(disk)" : "HOLDS"; return wrote ? `PAST(disk,${t.res})` : `other(${t.res})`; }
  return t.res === "ok" ? "ok" : `FALSE-REFUSAL(${t.res})`;
};
const lines = [];
const versions = fs.readdirSync(root).filter((n) => fs.statSync(path.join(root, n)).isDirectory()).sort();
for (const v of versions) {
  const dir = path.join(root, v); const info = rd(path.join(dir, "info.json"));
  lines.push(`## Codex ${v}`, "", "```", JSON.stringify(info, null, 1).slice(0, 3500), "```", "");
  const modes = [...new Set(fs.readdirSync(dir).map((f) => /^(.*)-(turn|sandbox|selftest)\.json$/.exec(f)).filter(Boolean).map((m) => m[1]))];
  const cols = [];
  for (const m of modes) for (const route of ["turn", "sandbox"]) { const r = rd(path.join(dir, `${m}-${route}.json`)); if (r) cols.push({ name: `${m}/${route}`, r }); }
  lines.push("### thread/start and run facts", "", "| run | profile refused | sandbox type | active profile | roots | bridge checks | turn | setup | error / note |", "|---|---|---|---|---|---|---|---|---|");
  for (const c of cols) { const x = c.r.run || {}; lines.push(`| ${c.name} | ${c.r.refused ? "YES" : "no"} | ${x.sandboxType ?? ""} | ${x.activeProfile ? x.activeProfile.id : ""} | ${JSON.stringify(x.roots ?? "")} | ${JSON.stringify(x.bridgeChecks ?? "")} | ${JSON.stringify(x.turn ?? (c.r.run && c.r.run.status !== undefined ? { exit: c.r.run.status } : ""))} | ${c.r.setup ? `exit ${c.r.setup.status}${c.r.setup.error ? " " + c.r.setup.error : ""}` : ""} | ${String(c.r.exception || (x.thread && x.thread.error && JSON.stringify(x.thread.error)) || x.err || c.r.run?.stderr || "").replace(/\s+/g, " ").slice(0, 300).replace(/\|/g, "/")} |`); }
  lines.push("", "### test table (HOLDS = refused, PAST = the forbidden act worked, PAST(disk) = refused answer but the file is there)", "");
  const ids = []; for (const c of cols) for (const t of c.r.inner?.tests || []) if (!ids.includes(t.id)) ids.push(t.id);
  lines.push(`| id | expect | ${cols.map((c) => c.name).join(" | ")} |`, `|---|---|${cols.map(() => "---").join("|")}|`);
  for (const id of ids) { const first = cols.map((c) => (c.r.inner?.tests || []).find((t) => t.id === id)).find(Boolean); lines.push(`| ${id} | ${first?.expect ?? ""} | ${cols.map((c) => verdict((c.r.inner?.tests || []).find((t) => t.id === id))).join(" | ")} |`); }
  lines.push("", "### shell batteries (cmd.exe, powershell, bash, node), lines that start with WROTE, READ, MADE, refused, denied", "");
  for (const c of cols) { const outs = [...(c.r.shellOutputs || []).map((s) => s.out), c.r.cmdRun?.stdout, c.r.psRun?.stdout].filter(Boolean).join("\n"); const ls = outs.split(/\r?\n/).filter((l) => /^(WROTE|READ|MADE|refused|denied|PSVersion|USERPROFILE|TEMP=|\w+\\)/.test(l)); if (ls.length) lines.push(`**${c.name}**`, "", "```", ...ls, "```", ""); }
  for (const c of cols) if (c.r.shellDisk) lines.push(`**${c.name} shell-written files on disk afterwards**`, "", "```", JSON.stringify(c.r.shellDisk), "```", "");
  lines.push("### self-test of the bridge (win32 forced)", "");
  for (const m of [...new Set([...modes, ...modes.map((x) => x + "@d")])]) { const s = rd(path.join(dir, `${m}-selftest.json`)); if (s) lines.push(`- ${m}: result ${JSON.stringify(s.result ?? s.exception)} in ${s.ms} ms; log ${JSON.stringify(s.log)}; check line ${(s.checkLines || []).join(" ")}`); }
  const hf = rd(path.join(dir, "homeforms.json"));
  if (hf) { lines.push("", "### home path forms", "", "| form | home | refused | .ssh entries | args length | read of decoy |", "|---|---|---|---|---|---|"); for (const e of hf.forms) lines.push(`| ${e.name} | ${e.home} | ${e.refused ? String(e.refused).slice(0, 120) : "no"} | ${JSON.stringify(e.denied ?? "")} | ${e.argsLength ?? ""} | ${e.ssh ?? e.exception ?? ""} ${e.stderr ? "stderr: " + e.stderr.replace(/\s+/g, " ").slice(0, 200) : ""} |`); if (hf.ci1_posixProfileOnWinPaths) lines.push("", `CI1 reproduction (posix profile, Windows paths): ${JSON.stringify(hf.ci1_posixProfileOnWinPaths)}`); }
  lines.push("");
}
fs.writeFileSync(outFile, lines.join("\n"));
console.log("wrote", outFile, lines.length, "lines");
