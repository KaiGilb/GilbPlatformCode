// HACK-WIN7 run C (probe branch only, never landed): ACL facts for one path, by the bridge's own parser. Names, rules and hashes only; never the content of a file.
import fs from "node:fs"; import path from "node:path"; import { spawnSync } from "node:child_process";
const SYS = process.env.SystemRoot || "C:\\Windows";
const CN = process.env.COMPUTERNAME || "";
const fold = (t) => String(t || "").split(CN && CN.length > 2 ? CN : "\u0000").join("<M>").replace(/\r/g, "");
const last = (p) => (p.includes("\\") ? p.slice(p.lastIndexOf("\\") + 1) : p).toLowerCase();
const BROAD = { authenticatedUsers: /^authenticated users$/, users: /^users$/, everyone: /^everyone$/, interactive: /^interactive$/, e2euser2: /^e2euser2$/ };
const EXPECTED = new Set(["e2euser", "system", "administrators"]);
export function icaclsText(p, tree = true) { const r = spawnSync(path.join(SYS, "System32", "icacls.exe"), tree ? [p, "/T", "/C"] : [p], { encoding: "utf8", windowsHide: true, timeout: 60000 }); return { code: r.status, text: fold(String(r.stdout || "") + String(r.stderr || "")).split(p).join("<path>").slice(0, 12000), rawStdout: String(r.stdout || "") }; }
export function protectedFlag(p) { const r = spawnSync(path.join(SYS, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", `(Get-Acl -LiteralPath '${p.replace(/'/g, "''")}').AreAccessRulesProtected`], { encoding: "utf8", windowsHide: true, timeout: 60000 }); const t = String(r.stdout || "").trim(); return t === "True" ? true : t === "False" ? false : "ERR " + (String(r.stderr || "").trim().slice(0, 120) || r.status); }
/** B is the pinned bridge module (parseIcacls). */
export function aclFacts(B, p, o = {}) {
  const f = { path: o.label || "<path>" }; let ic; try { ic = icaclsText(p); } catch (e) { return { ...f, error: String(e).slice(0, 200) }; }
  f.icaclsExit = ic.code; f.icacls = ic.text;
  let pa = null; try { pa = B.parseIcacls(ic.rawStdout, p); } catch { /* none */ }
  if (!pa) { f.parsed = false; return f; }
  f.parsed = true; const fm = (a) => `${a.rel || "."}|${a.principal}|${a.perm}`.split(CN && CN.length > 2 ? CN : "\u0000").join("<M>");
  f.rules = pa.map(fm); f.explicitRules = pa.filter((a) => !a.perm.includes("(I)")).map(fm); f.inheritedRules = pa.filter((a) => a.perm.includes("(I)")).map(fm);
  f.inheritanceOffByIcacls = pa.every((a) => !a.perm.includes("(I)")); f.inheritanceProtectedByGetAcl = protectedFlag(p);
  const allow = {}, deny = {}; for (const a of pa) { const k = a.principal.split(CN && CN.length > 2 ? CN : "\u0000").join("<M>"); const tgt = a.perm.includes("(DENY)") ? deny : allow; (tgt[k] = tgt[k] || new Set()).add(a.perm.replace(/\(I\)/g, "")); }
  const flat = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, [...v]]));
  f.accountsWithAllowRights = flat(allow); f.accountsWithDenyRules = flat(deny);
  f.broad = {}; for (const [n, re] of Object.entries(BROAD)) f.broad[n] = { allow: Object.keys(allow).some((k) => re.test(last(k))), deny: Object.keys(deny).some((k) => re.test(last(k))) };
  f.allowAccountsOutsideE2euserSystemAdministrators = Object.keys(allow).filter((k) => !EXPECTED.has(last(k)));
  f.onlyE2euserSystemAdministratorsHaveRights = f.allowAccountsOutsideE2euserSystemAdministrators.length === 0;
  return f;
}
export const listTree = (root) => { const o = []; const w = (d) => { let ls; try { ls = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { o.push({ name: path.relative(root, d) || ".", err: e.code }); return; } for (const e of ls) { const f = path.join(d, e.name); if (e.isDirectory()) { o.push({ name: path.relative(root, f) + "/", dir: true }); w(f); } else { let s = null; try { s = fs.statSync(f).size; } catch { /* */ } o.push({ name: path.relative(root, f), size: s }); } } }; w(root); return o; };
