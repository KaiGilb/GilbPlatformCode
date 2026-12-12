// Preloaded (node --require) into the command the stand-in's `sandbox` subcommand runs. It makes the file calls of the VER1 self-test behave as a permission profile says,
// so the test's one JSON line is the real output of a real command: a denied read or a write outside the folder fails with EPERM, as on Codex 0.174 to 0.177.1 on macOS.
// FAKE_CODEX_SANDBOX_RULES is JSON: { none: [paths], read: [paths], writeRoot: "<folder>", open: [names of rules left out on purpose, for the failure modes] }.
const fs = require("node:fs");
const path = require("node:path");
const rules = JSON.parse(process.env.FAKE_CODEX_SANDBOX_RULES || "{}");
delete process.env.FAKE_CODEX_SANDBOX_RULES;
const open = new Set(rules.open || []);
// open "claude" leaves out only the `.claude` rule (the failure mode claude-writable).
const readRules = open.has("claude") ? (rules.read || []).filter((d) => !/[\\/]\.claude$/.test(d)) : (rules.read || []);
const real = (p) => {
  const abs = path.resolve(String(p));
  try { return fs.realpathSync(abs); } catch { /* not there yet: its folder's real path plus its name */ }
  try { return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)); } catch { return abs; }
};
const under = (p, d) => p === d || p.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
// A rule with `*` is a pattern (`*` one name, `**` any depth); open "nested" leaves the patterns out (the failure mode nested-writable).
const globRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\//g, "\u0001").replace(/\*\*/g, "\u0002").replace(/\*/g, "[^/]*").replace(/\u0001/g, "(?:.*/)?").replace(/\u0002/g, ".*") + "$");
// open "nested" leaves out the `.claude` patterns, "hooks" leaves out the patterns for what is in a nested `.git`, "nestedgit" the one for the `.git` name itself, "claudelink" the one for the `.claude` name itself.
const skipped = (d) => (open.has("nested") && /\/\.claude(\/\*\*)?$/.test(d)) || (open.has("hooks") && /\/\.git\/\*\*$/.test(d)) || (open.has("nestedgit") && /\/\.git$/.test(d)) || (open.has("claudelink") && /\/\.claude$/.test(d));
const hit = (p, d) => (d.includes("*") ? !skipped(d) && globRe(d).test(p) : under(p, d) || under(p, real(d)));
const either = (p, list) => list.some((d) => hit(p, d));
const denied = (what, p) => Object.assign(new Error(`EPERM: operation not permitted, ${what} '${p}'`), { code: "EPERM", errno: -1, syscall: what, path: String(p) });
const origRead = fs.readFileSync;
const origWrite = fs.writeFileSync;
fs.readFileSync = function (p, ...rest) {
  const r = real(p);
  if (!open.has("read") && either(r, rules.none || [])) throw denied("open", p);
  return origRead.call(fs, p, ...rest);
};
fs.writeFileSync = function (p, ...rest) {
  const r = real(p);
  const root = rules.writeRoot ? real(rules.writeRoot) : "";
  const inside = root && under(r, root);
  const tmp = (rules.tmpNames || []).some((n) => r === real(n));
  if (!(open.has("write") && !inside) && !(open.has("tmp") && tmp) && (!inside || either(r, rules.none || []) || (!open.has("hooks") && either(r, readRules)))) throw denied("open", p);
  return origWrite.call(fs, p, ...rest);
};
// A link made where the profile says none is refused the same way (Codex refuses a link named like a pattern: measured, SEC5).
const origSymlink = fs.symlinkSync;
fs.symlinkSync = function (target, p, ...rest) {
  const r = real(p);
  const root = rules.writeRoot ? real(rules.writeRoot) : "";
  if (!(root && under(r, root)) || either(r, rules.none || [])) throw denied("symlink", p);
  return origSymlink.call(fs, target, p, ...rest);
};
