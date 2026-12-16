/**
 * S-WIN2d-9 (B12): the Windows self-test's private folder is private before anything goes into it. icacls is injected (scripted answers), so this runs on every system;
 * the real icacls is proved in the Windows CI job `windows-codex-standard-user`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codexFolderPrivate, codexSelfTest, codexSelfTestRoot, parseIcacls, resetCodexSelfTestCache, seedCodexSandboxHome } from "../bridge/bridge.mjs";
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
/** A scripted icacls: `rules(dir)` gives the own rules of a folder (an array of rule texts, or a raw string); a closing call is recorded and, when `lock(dir)` says so, switches the folder to the private rules. */
function scripted(rules, over = {}) {
  const calls = [];
  const closed = new Set();
  const run = async (_file, args) => {
    calls.push(args);
    if (args.includes("/inheritance:r")) { const ok = over.lockCode === undefined || over.lockCode === 0; if (ok && !over.neverClose?.(args[0])) closed.add(args[0]); return { code: over.lockCode ?? 0, stdout: "" }; }
    const dir = args[0];
    const r = closed.has(dir) ? OWN : rules(dir);
    return { code: 0, stdout: typeof r === "string" ? r : text(dir, r) };
  };
  return { run, calls, closed };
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
  it("S-WIN2d-9 B12 3: a root Authenticated Users may modify falls to the local folder, which is closed and read back", async () => {
    const la = tmp("la"); const logs = [];
    const s = scripted((d) => (d === "C:\\shared" ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : [`${USER}:(F)`, "Everyone:(F)"]));
    const r = await codexSelfTestRoot({ requested: "C:\\shared", env: envFor(la), run: s.run, log: (l) => logs.push(l) });
    const local = path.join(la, "gilb-codex-selftest");
    expect(r).toEqual({ kind: "local", root: local });
    expect(fs.lstatSync(local).isDirectory()).toBe(true);
    expect(closings(s.calls)).toEqual([[local, "/inheritance:r", "/grant:r", `${USER}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"]]);
    expect(logs).toEqual(["codex self-test: private folder root: local"]);
    expect(logs.join("\n")).not.toContain("e2euser");
  });
  it("S-WIN2d-9 B12 4: when the local folder still shows Everyone after closing, there is no private root", async () => {
    const la = tmp("la"); const logs = [];
    const s = scripted((d) => (d === "C:\\shared" ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : [...OWN, "Everyone:(F)"]), { neverClose: (d) => d !== "C:\\shared" });
    const r = await codexSelfTestRoot({ requested: "C:\\shared", env: envFor(la), run: s.run, log: (l) => logs.push(l) });
    expect(r).toEqual({ kind: "none", root: null });
    expect(logs).toEqual(["codex self-test: no private folder for the set-up sandbox folders (the temp folder is shared); the test runs without them", "codex self-test: private folder root: none"]);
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
  it("S-WIN2d-9 B12 6: icacls text that cannot be read, or an icacls that fails, is not private", async () => {
    const la = tmp("la");
    const s = scripted(() => "garbage\n", { lockCode: 1 });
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

  it("S-WIN2d-9 B12 4: no private root: the self-test makes no seeding copy, takes the set-up sentence path, and removes its folder", async () => {
    const t = tmp("t"), la = tmp("la"), src = person(); let held = null;
    const s = scripted((d) => (d === t ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : [...OWN, "Everyone:(F)"]), { neverClose: (d) => d !== t && !d.startsWith(t) });
    const res = await go(t, la, s.run, { src, rest: { afterSeed: async (i) => { held = { ...i, names: fs.readdirSync(i.codexHome) }; } } }, { FAKE_CODEX_SELFTEST: "thread-error" });
    expect(held).toMatchObject({ seeded: false, names: [] });
    expect(res.reason).toBe("winsetup: the thread did not start without a set-up sandbox for this account");
    expect(s.calls.some((a) => a.some((x) => String(x).includes(".sandbox")))).toBe(false); // the source's rules were never read
    expect(leftovers(t)).toEqual([]);
  });
  it("S-WIN2d-9 B12 3: a shared requested root: the folder is made in the local root, not in the requested one, and is closed before seeding", async () => {
    const t = tmp("t"), la = tmp("la"), src = person(); let held = null;
    const s = scripted((d) => (d === t ? [...OWN, "NT AUTHORITY\\Authenticated Users:(I)(M)"] : d.includes(".sandbox") ? OWN : OWN));
    await go(t, la, s.run, { src, rest: { afterSeed: async (i) => { held = { base: path.dirname(i.codexHome), seeded: i.seeded }; } } }, { FAKE_CODEX_SELFTEST: "thread-error" });
    expect(held.base.startsWith(path.join(la, "gilb-codex-selftest"))).toBe(true);
    expect(leftovers(t)).toEqual([]);
    expect(fs.readdirSync(path.join(la, "gilb-codex-selftest"))).toEqual([]); // the root itself stays, empty
    const order = closings(s.calls).map((a) => a[0]);
    expect(order[0]).toBe(path.join(la, "gilb-codex-selftest")); // the local root, then the base, then (when seeding) the Codex home
    expect(order[1].startsWith(order[0])).toBe(true);
  });
  it("S-WIN2d-9 B12 2: when the base cannot be closed it is not seeded and the test still runs", async () => {
    const t = tmp("t"), la = tmp("la"), src = person(); let held = null; const logs = [];
    const s = scripted((d) => (path.basename(d).startsWith("gilb-codex-selftest-") ? [...OWN, "Everyone:(F)"] : OWN), { neverClose: (d) => path.basename(d).startsWith("gilb-codex-selftest-") });
    await go(t, la, s.run, { src, rest: { log: (l) => logs.push(l), afterSeed: async (i) => { held = i; } } }, { FAKE_CODEX_SELFTEST: "thread-error" });
    expect(held.seeded).toBe(false);
    expect(logs.some((l) => l.includes("could not be closed"))).toBe(true);
    expect(logs.join("\n")).not.toContain("e2euser");
    expect(leftovers(t)).toEqual([]);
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
