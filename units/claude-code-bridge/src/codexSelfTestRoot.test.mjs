/**
 * S-WIN2d-9 (B12): the Windows self-test's private folder is private before anything goes into it. icacls is injected (scripted answers), so this runs on every system;
 * the real icacls is proved in the Windows CI job `windows-codex-standard-user`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CODEX_NO_PRIVATE_FOLDER_MSG, codexFolderPrivate, codexSafeAnswer, codexSelfTest, codexSelfTestFor, codexSelfTestRoot, codexSelfTestUnsafe, parseIcacls, resetCodexSelfTestCache, seedCodexSandboxHome } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 40000, hookTimeout: 30000 });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const BOX = "runnervm97w80";
const USER = `${BOX}\\e2euser`;
const dirs = [];
const tmp = (tag) => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `root-${tag}-`))); dirs.push(d); return d; };
afterEach(async () => { vi.restoreAllMocks(); resetCodexSelfTestCache(); while (dirs.length) await removeTestDir(dirs.pop()); });

const OWN = [`${USER}:(OI)(CI)(F)`, "NT AUTHORITY\\SYSTEM:(OI)(CI)(F)", "BUILTIN\\Administrators:(OI)(CI)(F)"];
const text = (root, aces) => `${aces.map((a, n) => (n === 0 ? `${root} ${a}` : `${" ".repeat(root.length + 1)}${a}`)).join("\n")}\n\nSuccessfully processed 1 files; Failed processing 0 files\n`;
/** A scripted icacls: `rules(dir)` gives the own rules of a folder (an array of rule texts, or a raw string). Every call is recorded. */
function scripted(rules, over = {}) {
  const calls = [];
  const run = async (_file, args) => {
    calls.push(args);
    if (args.includes("/inheritance:r")) return { code: over.lockCode ?? 0, stdout: "" };
    const dir = args[0];
    const r = rules(dir);
    return { code: 0, stdout: typeof r === "string" ? r : text(dir, r) };
  };
  return { run, calls };
}
const closings = (calls) => calls.filter((a) => a.includes("/inheritance:r"));
function envFor(la) { return { USERNAME: "e2euser", USERDOMAIN: BOX, SystemRoot: "C:\\Windows", LOCALAPPDATA: la }; }

describe("S-WIN2d-9 B12: which root the self-test's private folder is made in", () => {
  it("S-WIN2d-9 B12 1: a requested root with only the user, SYSTEM and Administrators is used as it is", async () => {
    const la = tmp("la"); const logs = [];
    const s = scripted(() => OWN);
    const r = await codexSelfTestRoot({ requested: "C:\\priv", env: envFor(la), run: s.run, log: (l) => logs.push(l) });
    expect(r).toEqual({ kind: "requested", root: "C:\\priv" });
    expect(s.calls).toEqual([["C:\\priv"]]);
    expect(logs).toEqual(["codex self-test: private folder root: requested"]);
  });
  it("S-WIN2d-9 B12 2: a read-only rule for Users is allowed", async () => {
    const s = scripted(() => [...OWN, "BUILTIN\\Users:(OI)(CI)(RX)"]);
    expect((await codexSelfTestRoot({ requested: "C:\\priv", env: envFor(tmp("la")), run: s.run })).kind).toBe("requested");
  });
  it("S-WIN2d-9 B12 3: a root Authenticated Users may modify falls to the local folder, which inherits (no /inheritance:r call) and is read back as private", async () => {
    const la = tmp("la"); const logs = [];
    const s = scripted((d) => (d === "C:\\shared" ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : [...OWN, `${BOX}\\CodexSandboxUsers:(I)(OI)(CI)(RX)`]));
    const r = await codexSelfTestRoot({ requested: "C:\\shared", env: envFor(la), run: s.run, log: (l) => logs.push(l) });
    const local = path.join(la, "gilb-codex-selftest");
    expect(r).toEqual({ kind: "local", root: local });
    expect(fs.lstatSync(local).isDirectory()).toBe(true);
    expect(closings(s.calls)).toEqual([]);
    const grant = [local, "/grant", "CodexSandboxUsers:(OI)(CI)(RX)"];
    expect(s.calls).toEqual([["C:\\shared"], grant, [local]]); // the grant is on the local folder only, then the read-back
    expect(logs).toEqual(["codex self-test: sandbox read rule on the local test folder: set", "codex self-test: private folder root: local"]);
    expect(logs.join("\n")).not.toContain("e2euser");
  });
  it("S-WIN2d-9 B12 3c: a failing grant still gives local when the read-back is private; the group is never granted on the requested root", async () => {
    const la = tmp("la"); const logs = [];
    const calls = [];
    const run = async (_f, a) => { calls.push(a); if (a.includes("/grant")) return { code: 1332, stdout: "" }; const r = a[0] === "C:\\shared" ? [...OWN, "BUILTIN\\Users:(M)"] : OWN; return { code: 0, stdout: text(a[0], r) }; };
    const r = await codexSelfTestRoot({ requested: "C:\\shared", env: envFor(la), run, log: (l) => logs.push(l) });
    expect(r.kind).toBe("local");
    expect(logs[0]).toBe("codex self-test: sandbox read rule on the local test folder: not set");
    expect(calls.filter((a) => a.includes("/grant")).map((a) => a[0])).toEqual([path.join(la, "gilb-codex-selftest")]);
    const ok = scripted(() => OWN);
    await codexSelfTestRoot({ requested: "C:\\priv", env: envFor(la), run: ok.run });
    expect(ok.calls.some((a) => a.includes("/grant"))).toBe(false); // a private requested root is not touched
  });
  it("S-WIN2d-9 B12 3b: a root that shows the sandbox group's read rule (inherited, RX) is private as it is", async () => {
    const s = scripted(() => [...OWN, `${BOX}\\CodexSandboxUsers:(I)(OI)(CI)(RX)`]);
    expect((await codexSelfTestRoot({ requested: "C:\\priv", env: envFor(tmp("la")), run: s.run })).kind).toBe("requested");
  });
  it("S-WIN2d-9 B12 4: when the local folder shows Everyone, there is no private root", async () => {
    const la = tmp("la"); const logs = [];
    const s = scripted((d) => (d === "C:\\shared" ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : [...OWN, "Everyone:(F)"]));
    const r = await codexSelfTestRoot({ requested: "C:\\shared", env: envFor(la), run: s.run, log: (l) => logs.push(l) });
    expect(r).toEqual({ kind: "none", root: null });
    expect(closings(s.calls)).toEqual([]);
    expect(logs).toEqual(["codex self-test: sandbox read rule on the local test folder: set", "codex self-test: no private folder for the set-up sandbox folders (the temp folder is shared); the test runs without them", "codex self-test: private folder root: none"]);
  });
  it("S-WIN2d-9 B12 5: rights spelled as lists are read token by token", () => {
    const rows = (a) => parseIcacls(text("C:\\r", [a]), "C:\\r");
    expect(codexFolderPrivate(rows("CONTOSO\\other:(OI)(CI)(S,WD,AD)"), USER)).toBe(false);
    expect(codexFolderPrivate(rows("CONTOSO\\other:(S,RD,REA,RA,X)"), USER)).toBe(true);
    for (const r of ["F", "M", "W", "D", "DC", "WD", "AD", "WDAC", "WO", "WA", "WEA", "GA", "GW", "MA"]) expect(codexFolderPrivate(rows(`CONTOSO\\other:(OI)(CI)(RX,${r})`), USER)).toBe(false);
    expect(codexFolderPrivate(rows("CREATOR OWNER:(OI)(CI)(IO)(F)"), USER)).toBe(true);
    expect(codexFolderPrivate(rows(`${BOX}\\E2EUSER:(F)`), USER)).toBe(true);
    expect(codexFolderPrivate(rows("CONTOSO\\other:(I)(R)"), USER, true)).toBe(false); // an inherited rule is refused where nothing may be inherited
  });
  it("S-WIN2d-9 B12 5b: delete spelled out (DE) is a write right", () => {
    const rows = (a) => parseIcacls(text("C:\\r", [a]), "C:\\r");
    expect(codexFolderPrivate(rows("CONTOSO\\other:(OI)(CI)(DE)"), USER)).toBe(false);
  });
  it("S-WIN2d-9 B12 6: icacls text that cannot be read, or an icacls that fails, is not private", async () => {
    const la = tmp("la");
    const s = scripted(() => "garbage\n");
    expect((await codexSelfTestRoot({ requested: "C:\\x", env: envFor(la), run: s.run })).kind).toBe("none");
    const t = { run: async () => { throw new Error("no icacls"); } };
    expect((await codexSelfTestRoot({ requested: "C:\\x", env: envFor(tmp("la")), run: t.run })).kind).toBe("none");
    expect((await codexSelfTestRoot({ requested: "C:\\x", env: { ...envFor(la), USERNAME: "a,b" }, run: s.run })).kind).toBe("none");
  });
  it("S-WIN2d-9 B12 7: a local folder that is a link is not used", async (ctx) => {
    const la = tmp("la"); const other = tmp("other");
    try { fs.symlinkSync(other, path.join(la, "gilb-codex-selftest"), "junction"); } catch { return ctx.skip("a link cannot be made on this machine"); }
    const s = scripted((d) => (d === "C:\\shared" ? [...OWN, "BUILTIN\\Users:(M)"] : OWN));
    const r = await codexSelfTestRoot({ requested: "C:\\shared", env: envFor(la), run: s.run });
    expect(r.kind).toBe("none");
    expect(closings(s.calls)).toEqual([]);
  });
});

describe("S-WIN2d-9 B12: the self-test with those roots, and the checks right before the copy", () => {
  const ST = { command: process.execPath, prefix: [FAKE_CODEX] };
  const leftovers = (d) => fs.readdirSync(d).filter((n) => n.startsWith("gilb-codex-selftest-"));
  const person = () => {
    const d = tmp("person"); const src = path.join(d, ".codex");
    for (const [f, t] of [[".sandbox/setup_marker.json", "M"], [".sandbox-secrets/sandbox_users.json", "S"]]) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.writeFileSync(path.join(src, f), t); }
    return src;
  };
  const go = (t, la, run, over = {}, envOver = {}) => codexSelfTest({
    launch: ST, version: "0.174.0", settleMs: 80, platform: "win32", tmpRoot: t,
    env: { ...envFor(la), CODEX_HOME: over.src, PATH: process.env.PATH, TMPDIR: t, ...envOver }, keepEnv: ["FAKE_CODEX_SELFTEST", "FAKE_CODEX_WIN_READINESS"],
    listRun: async () => "LEFT 0\n", seedRun: run, ...over.rest,
  }).then((r) => { resetCodexSelfTestCache(); return r; });

  /** A launch that leaves a marker file when it is started at all. */
  const marked = (t) => { const mark = path.join(t, "started.txt"); const script = path.join(t, "mark.mjs"); fs.writeFileSync(script, `import fs from "node:fs"; fs.appendFileSync(${JSON.stringify(mark)}, "x");`); return { launch: { command: process.execPath, prefix: [script] }, mark }; };
  it("S-WIN2d-9 B12 4: no private root: Codex is never started, no folder is made, the answer is unsafe (kept, codeTurns false) with the person's sentence", async () => {
    const t = tmp("t"), la = tmp("la"), src = person(); const logs = []; const m = marked(tmp("m")); let held = 0;
    const s = scripted((d) => (d === t ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : [...OWN, "Everyone:(F)"]));
    const res = await codexSelfTest({ launch: m.launch, version: "0.174.0", platform: "win32", tmpRoot: t, env: { ...envFor(la), CODEX_HOME: src, PATH: process.env.PATH }, keepEnv: [], listRun: async () => "LEFT 0\n", seedRun: s.run, log: (l) => logs.push(l), afterSeed: async () => { held++; } });
    expect(res).toEqual({ ok: false, reason: "noprivate: no private folder for the safety test", kind: "unsafe" });
    expect(codexSafeAnswer(res)).toBe("noprivate");
    expect(fs.existsSync(m.mark)).toBe(false);
    expect(held).toBe(0);
    expect(leftovers(t)).toEqual([]);
    expect(fs.readdirSync(path.join(la, "gilb-codex-selftest"))).toEqual([]);
    expect(logs).toContain("codex self-test: no private folder for the safety test (the temp folder can be changed by other accounts); Codex was not started");
    expect(logs.join("\n")).not.toContain("e2euser");
    expect(CODEX_NO_PRIVATE_FOLDER_MSG).toBe("Codex can't run code on this computer yet: the bridge found no private folder for its safety test, because your temp folder can be changed by other accounts. Set TEMP to a folder only you can change, then restart the bridge.");
    // kept as `unsafe`: the next turn does not run it again (no "Try again" loop) and hello says codeTurns false
    const launch = { command: process.execPath, prefix: [path.join(tmp("m2"), "x.mjs")] };
    const first = await codexSelfTestFor({ launch, version: "0.174.0", platform: "win32", tmpRoot: t, env: { ...envFor(la), CODEX_HOME: src }, keepEnv: [], seedRun: s.run });
    expect(first.kind).toBe("unsafe");
    expect(codexSelfTestUnsafe({ launch, version: "0.174.0" })).toBe(true);
  });
  it("S-WIN2d-9 B12 4b: the answer words of the other kinds are unchanged", () => {
    expect(codexSafeAnswer({ ok: true })).toBe("ok");
    expect(codexSafeAnswer({ ok: false, reason: "winsetup: x", kind: "unfinished" })).toBe("setup");
    expect(codexSafeAnswer({ ok: false, reason: "timed out", kind: "unfinished" })).toBe("unfinished");
    expect(codexSafeAnswer({ ok: false, reason: "sandbox: x", kind: "unsafe" })).toBe("unsafe");
  });
  it("S-WIN2d-9 B12 3: a shared requested root: the folder is made in the local root, not in the requested one, and only its Codex home is locked", async () => {
    const t = tmp("t"), la = tmp("la"), src = person(); let held = null;
    const s = scripted((d) => (d === t ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : [...OWN, `${BOX}\\CodexSandboxUsers:(I)(OI)(CI)(RX)`]));
    await go(t, la, s.run, { src, rest: { afterSeed: async (i) => { held = { base: path.dirname(i.codexHome), seeded: i.seeded }; } } }, { FAKE_CODEX_SELFTEST: "thread-error" });
    expect(held.base.startsWith(path.join(la, "gilb-codex-selftest"))).toBe(true);
    expect(leftovers(t)).toEqual([]);
    expect(fs.readdirSync(path.join(la, "gilb-codex-selftest"))).toEqual([]); // the root itself stays, empty
    // only the Codex home is locked (by the seeding); neither the local root nor the base gets a lock call
    expect(closings(s.calls).map((a) => a[0])).toEqual([path.join(held.base, "codex")]);
    const grants = s.calls.filter((a) => a.includes("/grant") && a.includes("CodexSandboxUsers:(OI)(CI)(RX)")).map((a) => a[0]);
    expect(grants).toEqual([path.join(la, "gilb-codex-selftest")]); // never on the requested root, the base or the Codex home
  });
  it("S-WIN2d-9 B12 2: when the base is read back as not private, Codex is never started, the base is removed and the answer is the same as for no private root", async () => {
    const t = tmp("t"), la = tmp("la"), src = person(); const logs = []; const m = marked(tmp("m")); let held = 0;
    const s = scripted((d) => (path.basename(d).startsWith("gilb-codex-selftest-") ? [...OWN, "Everyone:(F)"] : OWN));
    const res = await codexSelfTest({ launch: m.launch, version: "0.174.0", platform: "win32", tmpRoot: t, env: { ...envFor(la), CODEX_HOME: src, PATH: process.env.PATH }, keepEnv: [], listRun: async () => "LEFT 0\n", seedRun: s.run, log: (l) => logs.push(l), afterSeed: async () => { held++; } });
    expect(codexSafeAnswer(res)).toBe("noprivate");
    expect(fs.existsSync(m.mark)).toBe(false);
    expect(held).toBe(0);
    expect(leftovers(t)).toEqual([]);
    expect(logs.join("\n")).not.toContain("e2euser");
  });

  const seedRig = () => {
    const d = tmp("seed"); const src = person();
    const base = path.join(d, "gilb-codex-selftest-aaaa"); const codexHome = path.join(base, "codex");
    fs.mkdirSync(codexHome, { recursive: true });
    const calls = []; const run = async (_f, a) => { calls.push(a); return { code: 0, stdout: "" }; };
    return { d, src, base, codexHome, calls, run, env: { CODEX_HOME: src, USERNAME: "e2euser", USERDOMAIN: BOX, SystemRoot: "C:\\Windows" } };
  };
  it("S-WIN2d-9 B12 8: right before the copy, a Codex home that is a link, a base that is not allowed, or a Codex home that is not empty ends in no copy and no icacls call", async () => {
    const a = seedRig(); const other = tmp("other");
    fs.rmSync(a.codexHome, { recursive: true }); let linked = true;
    try { fs.symlinkSync(other, a.codexHome, "junction"); } catch { linked = false; }
    if (linked) {
      const r = await seedCodexSandboxHome({ env: a.env, base: a.base, codexHome: a.codexHome, run: a.run });
      expect(r).toEqual({ ok: false, probeFile: null });
      expect(fs.readdirSync(other)).toEqual([]); expect(a.calls).toEqual([]);
    }
    const b = seedRig(); fs.writeFileSync(path.join(b.codexHome, "planted"), "x");
    expect((await seedCodexSandboxHome({ env: b.env, base: b.base, codexHome: b.codexHome, run: b.run })).ok).toBe(false);
    expect(fs.readdirSync(b.codexHome)).toEqual(["planted"]); expect(b.calls).toEqual([]);
    const c = seedRig();
    expect((await seedCodexSandboxHome({ env: c.env, base: c.base, codexHome: c.codexHome, allowed: false, run: c.run })).ok).toBe(false);
    expect(fs.readdirSync(c.codexHome)).toEqual([]); expect(c.calls).toEqual([]);
    const e = seedRig(); const real = tmp("real"); fs.rmSync(e.base, { recursive: true });
    let linkedBase = true; try { fs.symlinkSync(real, e.base, "junction"); fs.mkdirSync(path.join(real, "codex")); } catch { linkedBase = false; }
    if (linkedBase) { expect((await seedCodexSandboxHome({ env: e.env, base: e.base, codexHome: e.codexHome, run: e.run })).ok).toBe(false); expect(e.calls).toEqual([]); }
    if (!linked || !linkedBase) console.log("S-WIN2d-9 B12 8: a link could not be made on this machine; the link part was skipped");
  });
  it("S-WIN2d-9 B12 9: not Windows: the root function is not called and icacls never runs", async () => {
    const t = tmp("t"), la = tmp("la"), src = person(); const s = scripted(() => OWN);
    await codexSelfTest({ launch: ST, version: "0.174.0", settleMs: 80, platform: process.platform === "darwin" ? "darwin" : "linux", tmpRoot: t, env: { ...envFor(la), CODEX_HOME: src, PATH: process.env.PATH, TMPDIR: t }, keepEnv: [], seedRun: s.run });
    resetCodexSelfTestCache();
    expect(s.calls).toEqual([]);
    expect(fs.existsSync(path.join(la, "gilb-codex-selftest"))).toBe(false);
    expect(leftovers(t)).toEqual([]);
  });
});
