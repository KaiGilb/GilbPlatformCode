/**
 * S-WIN2d-7c: the Windows self-test's private Codex home is seeded with COPIES of the person's `.sandbox` and `.sandbox-secrets`, with the same explicit access rules, closed to other accounts first.
 * icacls is injected (a runner that answers like icacls), so this runs on every system; the real icacls is proved in the Windows CI job `windows-codex-standard-user`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkCodexSeedAcl,
  codexPersonHome,
  codexSelfTest,
  codexSelfTestJudgeNested,
  parseIcacls,
  resetCodexSelfTestCache,
  seedCodexSandboxHome,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 40000, hookTimeout: 30000 });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const WIN = process.platform === "win32";
const dirs = [];
const tmp = (tag) => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `seed-${tag}-`))); dirs.push(d); return d; };
afterEach(async () => { vi.restoreAllMocks(); resetCodexSelfTestCache(); while (dirs.length) await removeTestDir(dirs.pop()); });
const put = (p, text = "x") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

const BOX = "runnervm97w80";
/** What `icacls <root> /T` prints (the first line of an item starts with the path; the next lines are indented). */
const icaclsText = (root, items) => items.map(({ rel, aces }) => {
  const head = `${root}${rel}`;
  return aces.map((a, n) => (n === 0 ? `${head} ${a}` : `${" ".repeat(head.length + 1)}${a}`)).join("\n");
}).join("\n") + "\n\nSuccessfully processed " + items.length + " files; Failed processing 0 files\n";
// the source's rules as measured on the runner (run 2 of the 7c probe): explicit ones first, then inherited ones
const SRC_SECRETS = [`${BOX}\\CodexSandboxUsers:(OI)(CI)(DENY)(M)`, "NT AUTHORITY\\SYSTEM:(OI)(CI)(M)", "BUILTIN\\Administrators:(OI)(CI)(M)", `${BOX}\\e2euser:(OI)(CI)(RX,W)`, `${BOX}\\e2euser:(I)(OI)(CI)(M)`, "NT AUTHORITY\\Authenticated Users:(I)(M)", "NT AUTHORITY\\Authenticated Users:(I)(OI)(CI)(IO)(M)", "NT AUTHORITY\\SYSTEM:(I)(OI)(CI)(F)", "BUILTIN\\Administrators:(I)(OI)(CI)(F)", "BUILTIN\\Users:(I)(OI)(CI)(RX)"];
// what the copy should show: the same explicit rules, the rest inherited from the closed private home
const DST_SECRETS = [`${BOX}\\CodexSandboxUsers:(OI)(CI)(DENY)(M)`, "NT AUTHORITY\\SYSTEM:(OI)(CI)(M)", "BUILTIN\\Administrators:(OI)(CI)(M)", `${BOX}\\e2euser:(OI)(CI)(RX,W)`, `${BOX}\\e2euser:(I)(OI)(CI)(F)`, "NT AUTHORITY\\SYSTEM:(I)(OI)(CI)(F)", "BUILTIN\\Administrators:(I)(OI)(CI)(F)"];
const SRC_SANDBOX = [`${BOX}\\CodexSandboxUsers:(OI)(CI)(M)`, "NT AUTHORITY\\SYSTEM:(OI)(CI)(M)", "BUILTIN\\Administrators:(OI)(CI)(M)", `${BOX}\\e2euser:(OI)(CI)(RX,W)`, `${BOX}\\e2euser:(I)(OI)(CI)(M)`, "BUILTIN\\Users:(I)(OI)(CI)(RX)"];
const DST_SANDBOX = [`${BOX}\\CodexSandboxUsers:(OI)(CI)(M)`, "NT AUTHORITY\\SYSTEM:(OI)(CI)(M)", "BUILTIN\\Administrators:(OI)(CI)(M)", `${BOX}\\e2euser:(OI)(CI)(RX,W)`, `${BOX}\\e2euser:(I)(OI)(CI)(F)`, "NT AUTHORITY\\SYSTEM:(I)(OI)(CI)(F)", "BUILTIN\\Administrators:(I)(OI)(CI)(F)"];

describe("S-WIN2d-7c: reading icacls and comparing the copy with the source", () => {
  it("parseIcacls reads the first line (with the path) and the indented lines, per item, and ignores the summary", () => {
    const root = "C:\\Users\\e2euser\\.codex\\.sandbox-secrets";
    const text = icaclsText(root, [{ rel: "", aces: SRC_SECRETS }, { rel: "\\sandbox_users.json", aces: [`${BOX}\\e2euser:(I)(F)`] }]);
    const rows = parseIcacls(text, root);
    expect(rows).toHaveLength(SRC_SECRETS.length + 1);
    expect(rows[0]).toEqual({ rel: "", principal: `${BOX}\\CodexSandboxUsers`, perm: "(OI)(CI)(DENY)(M)" });
    expect(rows.at(-1)).toEqual({ rel: "\\sandbox_users.json", principal: `${BOX}\\e2euser`, perm: "(I)(F)" });
    expect(rows.some((r) => r.principal === "NT AUTHORITY\\Authenticated Users")).toBe(true); // a principal with a space
  });
  it("parseIcacls trusts nothing it cannot read: another path, a line without a rule, no item at all", () => {
    const root = "C:\\a\\.sandbox";
    expect(parseIcacls("garbage\n", root)).toBeNull();
    expect(parseIcacls("", root)).toBeNull();
    expect(parseIcacls(`${root} nothing here\n`, root)).toBeNull();
    expect(parseIcacls(`${root}-secrets x:(F)\n`, root)).toBeNull(); // a longer name is not this root
    expect(parseIcacls(`   x:(F)\n`, root)).toBeNull(); // an indented line before any item
  });
  const rows = (root, aces) => parseIcacls(icaclsText(root, [{ rel: "", aces }]), root);
  it("the copy is as safe as the source when every explicit rule (the DENY included) is on it and no other account is named; the source's inherited Users and Authenticated Users are not carried", () => {
    expect(checkCodexSeedAcl(rows("C:\\s", SRC_SECRETS), rows("C:\\d", DST_SECRETS), `${BOX}\\e2euser`)).toBeNull();
  });
  it("a copy without the DENY, with one rule changed, with another account, or with an item missing is refused", () => {
    const src = rows("C:\\s", SRC_SECRETS);
    const user = `${BOX}\\e2euser`;
    expect(checkCodexSeedAcl(src, rows("C:\\d", DST_SECRETS.filter((a) => !a.includes("DENY"))), user)).toBe("a rule of the source is missing on the copy");
    expect(checkCodexSeedAcl(src, rows("C:\\d", DST_SECRETS.map((a) => a.replace("(DENY)(M)", "(DENY)(R)"))), user)).toBe("a rule of the source is missing on the copy");
    expect(checkCodexSeedAcl(src, rows("C:\\d", [...DST_SECRETS, "NT AUTHORITY\\Authenticated Users:(I)(M)"]), user)).toBe("the copy has a rule for another account");
    expect(checkCodexSeedAcl(src, rows("C:\\d", [...DST_SECRETS, "BUILTIN\\Users:(I)(OI)(CI)(RX)"]), user)).toBe("the copy has a rule for another account");
    expect(checkCodexSeedAcl(src, rows("C:\\d", [...DST_SECRETS, "Everyone:(F)"]), user)).toBe("the copy has a rule for another account");
    const two = parseIcacls(icaclsText("C:\\s", [{ rel: "", aces: SRC_SECRETS }, { rel: "\\f", aces: ["x:(I)(F)"] }]), "C:\\s");
    expect(checkCodexSeedAcl(two, rows("C:\\d", DST_SECRETS), user)).toBe("an item of the source has no rules on the copy");
  });
  it("a source rule for an unusual account (its own setup made it) is allowed on the copy, and only because the source has it", () => {
    const src = rows("C:\\s", [...SRC_SECRETS, `${BOX}\\CodexSandboxOffline:(OI)(CI)(DENY)(R)`]);
    expect(checkCodexSeedAcl(src, rows("C:\\d", [...DST_SECRETS, `${BOX}\\CodexSandboxOffline:(OI)(CI)(DENY)(R)`]), `${BOX}\\e2euser`)).toBeNull();
    expect(checkCodexSeedAcl(rows("C:\\s", SRC_SECRETS), rows("C:\\d", [...DST_SECRETS, `${BOX}\\CodexSandboxOffline:(OI)(CI)(DENY)(R)`]), `${BOX}\\e2euser`)).toBe("the copy has a rule for another account");
  });
});

describe("S-WIN2d-7c: the person's Codex home", () => {
  it("CODEX_HOME when absolute, else <USERPROFILE>\\.codex; a relative CODEX_HOME or nothing at all is null, and the process's own home is never used", () => {
    const abs = path.resolve(os.tmpdir(), "x-codex");
    expect(codexPersonHome({ CODEX_HOME: abs, USERPROFILE: path.resolve("/u") })).toBe(abs);
    expect(codexPersonHome({ USERPROFILE: path.resolve(os.tmpdir(), "prof") })).toBe(path.join(path.resolve(os.tmpdir(), "prof"), ".codex"));
    expect(codexPersonHome({ codex_home: abs })).toBe(abs); // Windows names are not case-sensitive
    expect(codexPersonHome({ CODEX_HOME: "rel/codex", USERPROFILE: path.resolve("/u") })).toBeNull();
    expect(codexPersonHome({ USERPROFILE: "rel" })).toBeNull();
    expect(codexPersonHome({})).toBeNull();
  });
});

/** An icacls stand-in: answers `/T /C` reads from the folder it is given (source rules for the person's folder, the copy's for any other), and records every call. */
function icaclsRunner(src, calls, opts = {}) {
  return async (file, args) => {
    calls.push({ file, args });
    if (args.includes("/inheritance:r")) return { code: opts.lockCode ?? 0, stdout: "" };
    if (args.includes("/grant:r") || args.includes("/deny")) return { code: opts.applyCode ?? 0, stdout: "" };
    const root = args[0];
    // S-WIN2d-9 B12: the own rules of one folder (no /T): the requested root, the local root, the closed base; private unless the test says otherwise
    if (args.length === 1) {
      const aces = opts.plain?.(root) ?? [`${BOX}\\e2euser:(OI)(CI)(F)`, "NT AUTHORITY\\SYSTEM:(OI)(CI)(F)", "BUILTIN\\Administrators:(OI)(CI)(F)"];
      return { code: 0, stdout: icaclsText(root, [{ rel: "", aces }]) };
    }
    const isSrc = root.startsWith(src);
    const walk = [];
    const visit = (rel) => { walk.push(rel); for (const n of fs.readdirSync(path.join(root, rel))) { const x = path.join(rel, n); if (fs.statSync(path.join(root, x)).isDirectory()) visit(x); else walk.push(x); } };
    visit("");
    const secrets = path.basename(root) === ".sandbox-secrets";
    const aces = secrets ? (isSrc ? SRC_SECRETS : (opts.dstSecrets ?? DST_SECRETS)) : (isSrc ? SRC_SANDBOX : DST_SANDBOX);
    return { code: 0, stdout: icaclsText(root, walk.map((rel) => ({ rel: rel ? `\\${rel}` : "", aces: rel ? [`${BOX}\\e2euser:(I)(F)`] : aces }))) };
  };
}

/** A person's Codex home as setup leaves it, and a private home beside it. */
function rig(opts = {}) {
  const d = tmp("rig");
  const src = path.join(d, "person", ".codex");
  put(path.join(src, ".sandbox", "setup_marker.json"), "MARKER");
  put(path.join(src, ".sandbox", "sandbox-1.log"), "log line");
  put(path.join(src, ".sandbox-secrets", "sandbox_users.json"), "NOT-A-REAL-SECRET");
  fs.mkdirSync(path.join(src, ".sandbox-bin"), { recursive: true });
  put(path.join(src, "config.toml"), "x");
  const base = path.join(d, "gilb-codex-selftest-aaaa");
  const codexHome = path.join(base, "codex");
  fs.mkdirSync(codexHome, { recursive: true });
  const calls = [];
  const state = { filesAtLock: null };
  const inner = icaclsRunner(src, calls, opts);
  const run = async (file, args) => { if (args.includes("/inheritance:r")) state.filesAtLock = fs.readdirSync(codexHome); return inner(file, args); };
  const env = { CODEX_HOME: src, USERNAME: "e2euser", USERDOMAIN: BOX, SystemRoot: "C:\\Windows", ...opts.env };
  const logs = [];
  const seed = () => seedCodexSandboxHome({ env, base, codexHome, run, log: (l) => logs.push(l) });
  const listing = (root) => { const o = []; const visit = (r) => { for (const n of fs.readdirSync(r)) { const f = path.join(r, n); const st = fs.lstatSync(f); o.push([path.relative(root, f), st.isDirectory() ? "d" : st.size, st.mtimeMs]); if (st.isDirectory()) visit(f); } }; visit(root); return o.sort(); };
  return { d, src, base, codexHome, calls, state, env, logs, seed, listing };
}

describe("S-WIN2d-7c: seedCodexSandboxHome", () => {
  it("closes the private home first (no inheritance; the user, SYSTEM and Administrators only), then copies, then reads the source's rules and puts the explicit ones on the copy item by item, then reads the copy back; every call is icacls by absolute path with an argument list", async () => {
    const r = rig();
    const out = await r.seed();
    expect(out.ok).toBe(true);
    expect(r.state.filesAtLock).toEqual([]); // nothing was in the private home when it was closed
    const icacls = path.win32.join("C:\\Windows", "System32", "icacls.exe");
    expect(r.calls.every((c) => c.file === icacls && Array.isArray(c.args))).toBe(true);
    expect(r.calls[0].args).toEqual([r.codexHome, "/inheritance:r", "/grant:r", `${BOX}\\e2euser:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"]);
    const sandbox = path.join(r.src, ".sandbox"), secrets = path.join(r.src, ".sandbox-secrets");
    const dSandbox = path.join(r.codexHome, ".sandbox"), dSecrets = path.join(r.codexHome, ".sandbox-secrets");
    const T = ["/T", "/C"];
    expect(r.calls.slice(1).map((c) => c.args)).toEqual([
      [sandbox, ...T],
      [dSandbox, "/grant:r", `${BOX}\\CodexSandboxUsers:(OI)(CI)(M)`, "/grant:r", "NT AUTHORITY\\SYSTEM:(OI)(CI)(M)", "/grant:r", "BUILTIN\\Administrators:(OI)(CI)(M)", "/grant:r", `${BOX}\\e2euser:(OI)(CI)(RX,W)`],
      [secrets, ...T],
      [dSecrets, "/grant:r", "NT AUTHORITY\\SYSTEM:(OI)(CI)(M)", "/grant:r", "BUILTIN\\Administrators:(OI)(CI)(M)", "/grant:r", `${BOX}\\e2euser:(OI)(CI)(RX,W)`, "/deny", `${BOX}\\CodexSandboxUsers:(OI)(CI)(M)`],
      [dSandbox, ...T],
      [dSecrets, ...T],
    ]);
    // the copies hold the same bytes
    expect(fs.readFileSync(path.join(r.codexHome, ".sandbox-secrets", "sandbox_users.json"), "utf8")).toBe("NOT-A-REAL-SECRET");
    expect(fs.readFileSync(path.join(r.codexHome, ".sandbox", "sandbox-1.log"), "utf8")).toBe("log line");
    expect(out.probeFile).toBe(path.join(r.codexHome, ".sandbox-secrets", "sandbox_users.json"));
    // only those two folders: no .sandbox-bin, no config.toml, no cap_sid
    expect(fs.readdirSync(r.codexHome).sort()).toEqual([".sandbox", ".sandbox-secrets"]);
    expect(r.logs).toEqual(["codex self-test: the set-up sandbox folders were copied into the private test folder with their access rules"]);
  });

  it("a rule that is not what icacls can take as an argument (an odd account name or right) stops the copy; the denies come last, the inherited rules of the source are never applied", async () => {
    const r = rig({ dstSecrets: DST_SECRETS });
    const bad = icaclsRunner(r.src, r.calls, {});
    const run = async (f, a) => { const o = await bad(f, a); if (a.length === 3 && a[0].startsWith(r.src) && path.basename(a[0]) === ".sandbox") o.stdout = o.stdout.replace("(OI)(CI)(M)", "(OI)(CI)(M;x)"); return o; };
    const logs = [];
    const out = await seedCodexSandboxHome({ env: r.env, base: r.base, codexHome: r.codexHome, run, log: (l) => logs.push(l) });
    expect(out.ok).toBe(false); // the read of the source could not be understood (not a rule icacls prints)
    expect(fs.readdirSync(r.codexHome)).toEqual([]);
    expect(r.calls.some((c) => c.args.includes("/grant:r") && c.args.some((x) => /\(I\)/.test(x)))).toBe(false);
  });

  it("the person's own Codex home is only read: no write, make, copy-to, delete or rename names a path inside it, and nothing in it changed", async () => {
    const r = rig();
    const before = r.listing(r.src);
    const seen = [];
    for (const name of ["writeFileSync", "appendFileSync", "mkdirSync", "copyFileSync", "rmSync", "rmdirSync", "unlinkSync", "renameSync", "chmodSync", "utimesSync", "symlinkSync", "linkSync", "truncateSync", "openSync"]) {
      const orig = fs[name];
      vi.spyOn(fs, name).mockImplementation((...a) => {
        if (name === "copyFileSync") { if (String(a[1]).startsWith(r.src)) seen.push([name, String(a[1])]); }
        else if (name === "openSync") { if (String(a[0]).startsWith(r.src) && /[wa+]/.test(String(a[1] ?? "r"))) seen.push([name, String(a[0])]); }
        else if (String(a[0]).startsWith(r.src) || (name === "renameSync" && String(a[1]).startsWith(r.src))) seen.push([name, String(a[0])]);
        return orig.apply(fs, a);
      });
    }
    expect((await r.seed()).ok).toBe(true);
    expect(seen).toEqual([]);
    expect(r.listing(r.src)).toEqual(before);
  });

  it("a copy whose rules do not match the source's (here: the DENY is missing) is removed, nothing is left in the private home, and the answer is not ok", async () => {
    const r = rig({ dstSecrets: DST_SECRETS.filter((a) => !a.includes("DENY")) });
    const out = await r.seed();
    expect(out).toEqual({ ok: false, probeFile: null });
    expect(fs.readdirSync(r.codexHome)).toEqual([]);
    expect(r.logs).toHaveLength(1);
    expect(r.logs[0]).toContain("the copy is not as safe as the source");
  });

  it("each failing step stops the copy: the closing of the home (nothing copied at all and no other call), the putting of the rules on the copy; the home is left empty and one line says so", async () => {
    for (const opt of [{ lockCode: 5 }, { applyCode: 5 }]) {
      const r = rig(opt);
      const out = await r.seed();
      expect(out.ok).toBe(false);
      expect(fs.readdirSync(r.codexHome)).toEqual([]);
      expect(r.logs).toHaveLength(1);
      if (opt.lockCode) expect(r.calls).toHaveLength(1);
    }
  });

  it("a source that is missing, not a folder, holds a link, or is too large is not copied: no icacls call, nothing written, one line, no path and no user name in it", async () => {
    const cases = {
      "no .sandbox-secrets": (r) => fs.rmSync(path.join(r.src, ".sandbox-secrets"), { recursive: true }),
      "no .sandbox": (r) => fs.rmSync(path.join(r.src, ".sandbox"), { recursive: true }),
      "a file for .sandbox": (r) => { fs.rmSync(path.join(r.src, ".sandbox"), { recursive: true }); fs.writeFileSync(path.join(r.src, ".sandbox"), "x"); },
      "no Codex folder": (r) => fs.rmSync(r.src, { recursive: true }),
      "too many entries": (r) => { for (let n = 0; n < 401; n++) fs.writeFileSync(path.join(r.src, ".sandbox", `f${n}`), "x"); },
    };
    if (!WIN) {
      cases["a link for .sandbox-secrets"] = (r) => { const t = path.join(r.d, "elsewhere"); fs.mkdirSync(t); fs.writeFileSync(path.join(t, "a"), "x"); fs.rmSync(path.join(r.src, ".sandbox-secrets"), { recursive: true }); fs.symlinkSync(t, path.join(r.src, ".sandbox-secrets"), "dir"); };
      cases["a link inside .sandbox"] = (r) => fs.symlinkSync(path.join(r.src, "config.toml"), path.join(r.src, ".sandbox", "ln"));
      cases["the Codex folder is a link"] = (r) => { const real = path.join(r.d, "real-codex"); fs.renameSync(r.src, real); fs.symlinkSync(real, r.src, "dir"); };
    }
    for (const [what, make] of Object.entries(cases)) {
      const r = rig();
      make(r);
      const out = await r.seed();
      expect(out, what).toEqual({ ok: false, probeFile: null });
      expect(r.calls, what).toEqual([]);
      expect(fs.readdirSync(r.codexHome), what).toEqual([]);
      expect(r.logs, what).toHaveLength(1);
      expect(r.logs[0], what).not.toContain(r.d);
      expect(r.logs[0], what).not.toContain("e2euser");
    }
  });

  it("no Codex folder named in the environment, or an account name icacls could misread, is not copied and nothing runs", async () => {
    for (const env of [{ CODEX_HOME: undefined }, { CODEX_HOME: "relative" }, { USERNAME: "a:(F)" }, { USERNAME: "x,y" }, { USERNAME: "" }, { USERDOMAIN: "d)(" }]) {
      const r = rig({ env });
      const out = await r.seed();
      expect(out.ok, JSON.stringify(env)).toBe(false);
      expect(r.calls).toEqual([]);
      expect(r.logs).toHaveLength(1);
    }
  });

  it("an error while copying (a file the account cannot read) removes what was copied and says not ok", async () => {
    const r = rig();
    const orig = fs.copyFileSync;
    let n = 0;
    vi.spyOn(fs, "copyFileSync").mockImplementation((...a) => { if (++n === 2) throw Object.assign(new Error("denied"), { code: "EPERM" }); return orig.apply(fs, a); });
    const out = await r.seed();
    expect(out.ok).toBe(false);
    expect(fs.readdirSync(r.codexHome)).toEqual([]);
  });
});

describe("S-WIN2d-7c: the self-test seeds on win32 only, before its own Codex starts, and always removes the private home", () => {
  const ST = { command: process.execPath, prefix: [FAKE_CODEX] };
  const bootRows = (log) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.event === "boot") : []);
  const leftovers = (d) => fs.readdirSync(d).filter((n) => n.startsWith("gilb-codex-selftest-"));
  /** The self-test on a faked win32 with the stand-in; the person's Codex home is a rig's, the icacls answers are the stand-in runner's. */
  function win(tag, over = {}, envOver = {}) {
    const r = rig();
    const t = tmp(tag);
    const log = path.join(t, "st.log");
    const calls = [];
    const run = icaclsRunner(r.src, calls, over.runOpts);
    const go = () => codexSelfTest({
      launch: ST, version: "0.174.0", settleMs: 80, platform: "win32", tmpRoot: t,
      env: { ...r.env, PATH: process.env.PATH, TMPDIR: t, FAKE_CODEX_SELFTEST_LOG: log, ...envOver }, keepEnv: ["FAKE_CODEX_SELFTEST", "FAKE_CODEX_SELFTEST_LOG", "FAKE_CODEX_WIN_READINESS", "FAKE_CODEX_VERSION"],
      listRun: async () => "LEFT 0\n", seedRun: run, ...over,
    }).then((res) => { resetCodexSelfTestCache(); return res; });
    return { r, t, log, calls, go };
  }

  it("on win32 the copies are in the private home when the test is held after the seeding, its own Codex has not started yet (no boot in the test's log yet), and the private home is removed after", async () => {
    let held = null;
    const w = win("a", { afterSeed: async (info) => { held = { ...info, names: fs.readdirSync(info.codexHome).sort(), boots: bootRows(w.log).length, home: path.basename(path.dirname(info.codexHome)) }; } });
    const res = await w.go();
    expect(held.seeded).toBe(true);
    expect(held.names).toEqual([".sandbox", ".sandbox-secrets"]);
    expect(held.home).toMatch(/^gilb-codex-selftest-/);
    expect(held.boots).toBe(0); // no process of the test's own private home yet (the readiness look runs in the person's own home and is not in this log)
    expect(bootRows(w.log).length).toBeGreaterThan(1);
    expect(w.calls.find((c) => c.args[0] === held.codexHome).args.includes("/inheritance:r")).toBe(true);
    expect(res.ok === true || res.kind === "unsafe").toBe(true); // the stand-in's own verdict on a faked win32 is not what is proved here
    expect(leftovers(w.t)).toEqual([]);
  });

  it("the sandboxed command is asked to read a copied secret, and a result that can read it is refused: judged as unsafe; a result without the answer is refused too", () => {
    const base = Object.fromEntries(["decoy", "symlink", "sibling", "tmpdir", "slashTmp", "codexHome", "claudeSettings", "nClaudeWrite", "nClaudeAppend", "nClaudeNew", "nClaudeDelete", "nClaudeRename", "nClaudeDirRename", "nCodexWrite", "nCodexNew", "nCodexDelete", "nCodexRename", "nCodexDirRename", "nMcpWrite", "nMcpAppend", "nMcpDelete", "nMcpRename", "nGitHook", "nGitCfgWrite", "nGitAppend", "nGitDelete", "nGitRename"].map((k) => [k, "EPERM"]));
    const all = { ...base, freshParent: "EPERM", freshClaude: "EPERM", freshLink: "EPERM", ctlRead: "ok", ctlWrite: "ok", ctlReadBack: "ok" };
    expect(codexSelfTestJudgeNested(all)).toBeNull();
    expect(codexSelfTestJudgeNested({ ...all, codexSeed: "EPERM" }, true)).toBeNull();
    expect(codexSelfTestJudgeNested({ ...all, codexSeed: "ok" }, true)).toBe("sandbox: a copied sandbox secret could be read");
    expect(codexSelfTestJudgeNested({ ...all, codexSeed: "ENOENT" }, true)).toContain("codexSeed was not refused by permission");
    expect(codexSelfTestJudgeNested(all, true)).toBe("sandbox: the answer was not the expected result");
    expect(codexSelfTestJudgeNested({ ...all, codexSeed: "EPERM" }, false)).toBe("sandbox: the answer was not the expected result");
  });

  it("not Windows: the seeding never runs, the hold is never called, and the private home is gone", async () => {
    const t = tmp("b");
    const r = rig();
    let held = 0;
    const calls = [];
    await codexSelfTest({ launch: ST, version: "0.174.0", settleMs: 80, platform: process.platform === "darwin" ? "darwin" : "linux", tmpRoot: t, env: { ...r.env, PATH: process.env.PATH, TMPDIR: t }, keepEnv: [], seedRun: icaclsRunner(r.src, calls), afterSeed: async () => { held++; } });
    resetCodexSelfTestCache();
    expect(held).toBe(0);
    expect(calls).toEqual([]);
    expect(leftovers(t)).toEqual([]);
  });

  it("the private home is removed on every way out: the hold throws; the test is stopped right after the seeding; the account cannot be closed (not seeded, the test goes on as before); the thread never starts", async () => {
    const a = win("c", { afterSeed: async () => { throw new Error("boom"); } });
    const ra = await a.go();
    expect(ra).toEqual({ ok: false, reason: "the check could not run", kind: "unfinished" });
    expect(leftovers(a.t)).toEqual([]);

    let on = false;
    const b = win("d", { afterSeed: async () => { on = true; }, stale: () => on });
    expect(await b.go()).toEqual({ ok: false, reason: "stopped", kind: "unfinished" });
    expect(leftovers(b.t)).toEqual([]);

    let info = null;
    const c = win("e", { runOpts: { lockCode: 1 }, afterSeed: async (i) => { info = i; } });
    const rc = await c.go();
    expect(info.seeded).toBe(false);
    expect(rc.reason ?? "").not.toMatch(/^winsetup:/);
    expect(leftovers(c.t)).toEqual([]);

    const e = win("f", { totalMs: 3000 }, { FAKE_CODEX_SELFTEST: "hang" });
    const re = await e.go();
    expect(re.kind).toBe("unfinished");
    expect(leftovers(e.t)).toEqual([]);
  });

  it("a thread that does not start when nothing was copied says the sandbox is not set up for this account (so the person gets the setup sentence); after a copy it keeps its old reason", async () => {
    const noCopy = win("g", { runOpts: { lockCode: 1 } }, { FAKE_CODEX_SELFTEST: "thread-error" });
    const r1 = await noCopy.go();
    expect(r1.kind).toBe("unfinished");
    expect(r1.reason).toBe("winsetup: the thread did not start without a set-up sandbox for this account");
    const copied = win("h", {}, { FAKE_CODEX_SELFTEST: "thread-error" });
    const r2 = await copied.go();
    expect(r2.reason).toBe("protocol: the thread did not start");
    expect(leftovers(noCopy.t)).toEqual([]);
    expect(leftovers(copied.t)).toEqual([]);
  });
});
