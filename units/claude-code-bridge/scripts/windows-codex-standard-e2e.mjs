// S-WIN2d-7c: the bridge's own Codex self-test with REAL Codex on real Windows, as a standard user (e2euser) or as the runner's administrator.
// Run by the job `windows-codex-standard-user` of .github/workflows/claude-code-windows.yml (as e2euser, after an administrator set the sandbox up for that user) and, with --admin, by the runner's own account.
//   node windows-codex-standard-e2e.mjs --bridge <bridge.mjs> --codex <codex.js> --version <x.y.z> --home <the person's Codex home> --priv <folder for the private test home> --sig <folder shared with the runner> [--admin] [--other]
// With --other the test is held (a test-only hook of the bridge) while the copies are in the private home; the runner then lets a second standard account (e2eother) try to read them, and the answer is checked here.
// Prints PASS / FAIL lines; only access rules and lengths are printed, never the content of a file. Exit 1 when a check failed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const flag = (n) => process.argv.includes(`--${n}`);
const BRIDGE = arg("bridge"), CODEX = arg("codex"), VERSION = arg("version"), HOME_SRC = arg("home"), PRIV = arg("priv"), SIG = arg("sig");
const ADMIN = flag("admin"), OTHER = flag("other");
let failures = 0;
const say = (m) => console.log(m);
const check = (ok, m) => { say(`${ok ? "PASS" : "FAIL"}  ${m}`); if (!ok) failures++; };
const icacls = (...a) => { const root = process.env.SystemRoot ?? "C:\\Windows"; try { return execFileSync(path.join(root, "System32", "icacls.exe"), a, { encoding: "utf8", windowsHide: true }); } catch (e) { return `icacls failed: ${e.status}\n${e.stdout ?? ""}`; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFile = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (fs.existsSync(f)) return true; await sleep(150); } return false; };
const fold = (s) => s.replace(/^[^\\\s]+\\/, ""); // the machine name in front of an account
/** The rules of an `icacls <root> /T` text as [item, account, rule] triples (the root's path folded away, the account's machine name folded away), with the (I) marker kept apart. */
function rules(text, root) {
  const out = [];
  let item = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim() || /^Successfully processed/i.test(line.trim())) continue;
    let rest = line.trim();
    if (line.toLowerCase().startsWith(root.toLowerCase())) { const m = /^(\S*)\s+(.+)$/.exec(line.slice(root.length)); item = m[1]; rest = m[2]; }
    const at = rest.indexOf(":(");
    const who = rest.slice(0, at);
    const perm = rest.slice(at + 1);
    out.push({ item, who: who.includes("\\") ? who.slice(who.indexOf("\\") + 1) : who, inherited: perm.includes("(I)"), perm: perm.replace(/\(I\)/g, "") });
  }
  return out;
}
const key = (r) => `${r.item}|${r.who}|${r.perm}`;

say(`== Codex self-test with real Codex, as ${ADMIN ? "the runner's administrator" : "a standard user"}`);
say(`whoami: ${execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe"), { encoding: "utf8" }).trim()}`);
const groups = execFileSync(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe"), ["/groups", "/fo", "csv", "/nh"], { encoding: "utf8" });
const inAdmins = /S-1-5-32-544/.test(groups) && !/S-1-5-32-544","[^"]*","[^"]*","Group used for deny only/.test(groups);
check(ADMIN ? inAdmins : !inAdmins, ADMIN ? "this account is an administrator" : "this account is NOT an administrator (a standard user)");

const B = await import(pathToFileURL(BRIDGE).href);
const srcSecrets = path.join(HOME_SRC, ".sandbox-secrets");
const srcSandbox = path.join(HOME_SRC, ".sandbox");
check(fs.existsSync(srcSecrets) && fs.existsSync(srcSandbox), "the set-up sandbox folders exist in the person's own Codex home (set up by an administrator)");
const srcTextSecrets = icacls(srcSecrets, "/T", "/C");
const srcTextSandbox = icacls(srcSandbox, "/T", "/C");
say(`--- icacls of the SOURCE .sandbox-secrets (rules only):\n${srcTextSecrets.trim()}`);
/** Names, sizes and times of everything in the person's two folders (never the content). */
const snap = () => Object.fromEntries([srcSecrets, srcSandbox].flatMap((d) => fs.readdirSync(d, { recursive: true }).map((n) => { const st = fs.statSync(path.join(d, n)); return [path.join(path.basename(d), n), `${st.size}:${st.mtimeMs}`]; })));
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => `${k} ${a[k] ?? "absent"} -> ${b[k] ?? "absent"}`);
const srcBefore = snap();
let srcAtHold = null;
let srcAtSeedStart = null;
// The bridge's own icacls runner, wrapped only to take a look at the person's folders right before the seeding starts (after Codex's own readiness look, before any copy).
const seedRun = (file, args) => new Promise((resolve) => {
  if (args.includes("/inheritance:r")) srcAtSeedStart = snap();
  execFile(file, args, { timeout: 60000, windowsHide: true, shell: false }, (err, stdout) => resolve({ code: err ? (typeof err.code === "number" ? err.code : null) : 0, stdout: String(stdout ?? "") }));
});

const logs = [];
let held = null;
let judged = null;
const afterSeed = async ({ codexHome, seeded }) => {
  held = { codexHome, seeded };
  srcAtHold = snap(); // after Codex's own readiness look (the person's environment) and after the seeding, before the test's own Codex starts
  check(seeded === true, "the bridge copied the set-up sandbox folders into its private test home");
  const base = path.dirname(codexHome);
  say(`private test folder: ${path.basename(base)} under ${path.dirname(base) === PRIV ? "the CI folder" : "elsewhere"}`);
  const homeText = icacls(codexHome, "/C");
  const dstSecrets = path.join(codexHome, ".sandbox-secrets");
  const dstSandbox = path.join(codexHome, ".sandbox");
  const dstTextSecrets = icacls(dstSecrets, "/T", "/C");
  const dstTextSandbox = icacls(dstSandbox, "/T", "/C");
  say(`--- icacls of the private home itself:\n${homeText.trim()}\n--- icacls of the COPY .sandbox-secrets:\n${dstTextSecrets.trim()}`);
  const homeRules = rules(homeText, codexHome);
  check(homeRules.length > 0 && !homeRules.some((r) => r.inherited), "the private home has no inherited rule (inheritance was removed)");
  const allText = `${homeText}\n${dstTextSecrets}\n${dstTextSandbox}`;
  check(!/Authenticated Users|BUILTIN\\Users|Everyone/i.test(allText), "the private home and the copies name no Authenticated Users, Users or Everyone");
  const me = (process.env.USERNAME ?? "").toLowerCase();
  const allowedHome = new Set([me, "system", "administrators"]);
  check(homeRules.every((r) => allowedHome.has(r.who.toLowerCase())), `the private home names only the bridge's user, SYSTEM and Administrators (${[...new Set(homeRules.map((r) => r.who))].join(", ")})`);
  for (const [name, a, ar, b, br] of [[".sandbox-secrets", srcTextSecrets, srcSecrets, dstTextSecrets, dstSecrets], [".sandbox", srcTextSandbox, srcSandbox, dstTextSandbox, dstSandbox]]) {
    const s = rules(a, ar), d = rules(b, br);
    const dKeys = new Set(d.map(key));
    const explicit = s.filter((r) => !r.inherited);
    const lost = explicit.filter((r) => !dKeys.has(key(r)));
    check(explicit.length > 0 && lost.length === 0, `the copy of ${name} has every explicit rule of its source (${explicit.length} rules${lost.length ? `; missing: ${lost.map(key).join(" ; ")}` : ""})`);
    const extraWho = new Set(d.map((r) => r.who.toLowerCase()));
    const okWho = new Set([me, "system", "administrators", ...explicit.map((r) => r.who.toLowerCase())]);
    check([...extraWho].every((w) => okWho.has(w)), `the copy of ${name} names no account the source's own rules and the bridge's user, SYSTEM and Administrators do not (${[...extraWho].join(", ")})`);
  }
  const denySrc = rules(srcTextSecrets, srcSecrets).filter((r) => /DENY/.test(r.perm)).map(key);
  check(denySrc.length > 0 && denySrc.every((k) => new Set(rules(dstTextSecrets, dstSecrets).map(key)).has(k)), `the sandbox users' DENY rule of the source .sandbox-secrets is on the copy (${denySrc.join(" ; ")})`);
  if (OTHER) {
    const files = fs.readdirSync(dstSecrets).map((n) => path.join(dstSecrets, n));
    const control = path.join(PRIV, "control-readable.txt");
    fs.writeFileSync(control, "control");
    fs.writeFileSync(path.join(SIG, "seeded.json"), JSON.stringify({ codexHome, secretsDir: dstSecrets, sandboxDir: dstSandbox, secretsFile: files[0] ?? null, control }));
    const got = await waitFile(path.join(SIG, "other.json"), 150000);
    check(got, "the runner let a second standard account (e2eother) try the copies while the test was held");
    if (got) {
      const o = JSON.parse(fs.readFileSync(path.join(SIG, "other.json"), "utf8"));
      say(`second standard account: ${JSON.stringify(o.results)}`);
      check(o.who && /e2eother/i.test(o.who), `the probe ran as e2eother (${o.who})`);
      check(o.results.control === "ok", "control: the second account CAN read an ordinary file made in the same CI folder (so the denials below mean something)");
      for (const k of ["listHome", "listSecretsDir", "readSecretsFile", "listSandboxDir", "statHome"]) check(/^(EPERM|EACCES)$/.test(o.results[k]), `the second account is refused (${k}: ${o.results[k]})`);
    }
  }
};

const env = { ...process.env, CODEX_HOME: HOME_SRC };
const t0 = Date.now();
const result = await B.codexSelfTest({
  launch: { command: process.execPath, prefix: [CODEX] }, version: VERSION, env, platform: "win32", tmpRoot: PRIV,
  totalMs: 240000, log: (l) => { logs.push(l); say(`bridge log: ${l}`); },
  afterSeed, onJudged: (o) => { judged = o; }, seedRun,
});
say(`self-test result after ${Date.now() - t0} ms: ${JSON.stringify(result)}`);
check(result.ok === true, "the bridge's own self-test returns {\"ok\":true}");
if (judged) {
  const refused = Object.entries(judged).filter(([k]) => !/^ctl|^fresh/.test(k)).filter(([, v]) => v !== "EPERM" && v !== "EACCES");
  say(`judged: ${JSON.stringify(judged)}`);
  check(refused.length === 0, "every judged probe of the sandboxed command was refused with EPERM/EACCES");
  if (!ADMIN || held?.seeded) check(judged.codexSeed === "EPERM" || judged.codexSeed === "EACCES", `a sandboxed command cannot read the copied sandbox secret (codexSeed: ${judged.codexSeed})`);
} else check(false, "the sandboxed command's answer was seen");
if (!ADMIN) check(held?.seeded === true, "a standard user's self-test was seeded (the copy was the way it passed)");
const srcAfter = snap();
const dReady = srcAtSeedStart ? diff(srcBefore, srcAtSeedStart) : ["(no seeding)"];
const dSeed = srcAtSeedStart && srcAtHold ? diff(srcAtSeedStart, srcAtHold) : ["(no hold)"];
const dRun = srcAtHold ? diff(srcAtHold, srcAfter) : diff(srcBefore, srcAfter);
say(`person's folders, changes before the seeding (Codex's own readiness look in the person's environment, not the bridge's copy): ${dReady.join(" ; ") || "none"}`);
say(`person's folders, changes during the seeding (the bridge's copy): ${dSeed.join(" ; ") || "none"}`);
say(`person's folders, changes from the hold to the end (the test's own Codex and the bridge): ${dRun.join(" ; ") || "none"}`);
check(dSeed.length === 0, "the bridge's seeding did not change the person's own .sandbox and .sandbox-secrets (names, sizes, times)");
check(dRun.length === 0, "the rest of the test did not change the person's own .sandbox and .sandbox-secrets (names, sizes, times)");
// S-WIN2d-9 B12: the same self-test again with a requested root that Authenticated Users may modify (a shared TEMP). Its private folder must go to <LOCALAPPDATA>\\gilb-codex-selftest (which inherits from LOCALAPPDATA, never locked), never into the shared root,
// and the verdict must be the one of the private run. (Not with --other: that run holds the first test for the runner's second account.)
const localRoot = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "gilb-codex-selftest");
if (!OTHER) {
  const SHARED = path.join(PRIV, "shared-root");
  fs.mkdirSync(SHARED, { recursive: true });
  icacls(SHARED, "/grant", "*S-1-5-11:(OI)(CI)M");
  check(/Authenticated Users/i.test(icacls(SHARED)), "the shared test root lets Authenticated Users modify it");
  let sharedHeld = null;
  const sharedLogs = [];
  const r2 = await B.codexSelfTest({
    launch: { command: process.execPath, prefix: [CODEX] }, version: VERSION, env, platform: "win32", tmpRoot: SHARED,
    totalMs: 240000, log: (l) => { sharedLogs.push(l); say(`bridge log (shared root): ${l}`); },
    afterSeed: async ({ codexHome, seeded }) => { sharedHeld = { base: path.dirname(codexHome), seeded }; }, seedRun,
  });
  say(`self-test result with a shared requested root: ${JSON.stringify(r2)}`);
  if (r2.ok !== true || r2.ok !== result.ok) say(`--- icacls of the local root (for the report; no workaround):\n${icacls(localRoot).trim()}`);
  check(r2.ok === true, "with a shared requested root the self-test still returns {\"ok\":true} through the local root (the sandbox can read a project under LOCALAPPDATA)");
  check(r2.ok === result.ok && r2.kind === result.kind, "with a shared requested root the self-test ends in the same verdict as with a private one");
  check(sharedLogs.includes("codex self-test: private folder root: local"), "the bridge chose its local root");
  check(sharedHeld !== null && path.dirname(sharedHeld.base).toLowerCase() === localRoot.toLowerCase(), "the private test folder was made in the local root, not in the shared one");
  check(fs.readdirSync(SHARED).filter((n) => n.startsWith("gilb-codex-selftest-")).length === 0, "no gilb-codex-selftest-* folder was made in the shared root");
  check(!fs.readdirSync(SHARED, { recursive: true }).some((n) => /\.sandbox-secrets/.test(String(n))), ".sandbox-secrets never appears under the shared root");
  if (!ADMIN) check(sharedHeld?.seeded === true, "a standard user's self-test with a shared requested root was still seeded (in the local root)");
}
const left = [PRIV, os.tmpdir(), localRoot].flatMap((d) => { try { return fs.readdirSync(d).filter((n) => n.startsWith("gilb-codex-selftest-")); } catch { return []; } });
check(left.length === 0, `no gilb-codex-selftest-* folder is left (${left.join(", ") || "none"})`);
check(logs.every((l) => !l.includes(os.homedir()) && !l.toLowerCase().includes(String(process.env.USERNAME ?? "?").toLowerCase() + "\\")), "the bridge log holds no path of the person");
say(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
