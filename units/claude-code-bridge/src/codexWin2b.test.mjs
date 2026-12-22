// @vitest-environment node
/**
 * S-WIN2b: Codex code turns on Windows (the elevated sandbox, its readiness check) and the nested tool-name rules on Windows and Linux (exact entries for what exists when the turn begins,
 * a walk and a quarantine after the turn), the hard-link check on every system, and the self-test that follows the same rules.
 * Pure parts run as they are; the turns run against the stand-in (fake-codex.mjs), with `codePlatform` set to linux or win32 on this host (the folder is the host's real folder).
 * What real Codex does on real Windows and Linux is measured in the probe run of branch kaizen/codex-win-measure (see the report), not here.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BRIDGE_BUILD,
  CODEX_AFTER_FAILED_MSG,
  CODEX_CHECK_AGAIN_NOTE,
  CODEX_GUARD_BROKEN_MSG,
  CODEX_DENIED_WALK_MAX_ENTRIES,
  CODEX_HARDLINK_MSG,
  CODEX_MAX_EXACT,
  codexMaxExact,
  CODEX_NESTED_ODD_MSG,
  CODEX_SCAN_MAX_ENTRIES,
  CODEX_SCAN_MAX_MS,
  CODEX_SCAN_TOO_MANY_MSG,
  codexTooManyMsg,
  CODEX_SHARED_FILES_MSG,
  codexUnreadableMsg,
  codexLongPath,
  CODEX_SELFTEST_STEP_MS_WIN,
  codexThreadOpenMs,
  CODEX_SELFTEST_TOTAL_MS_WIN,
  CODEX_TOP_MCP_CONTENT,
  CODEX_TOP_NAMES_MSG,
  CODEX_WIN_CODE_MSG,
  CODEX_WIN_SETUP_MSG,
  CODEX_WIN_STANDARD_SETUP_MSG,
  parseWhoamiGroups,
  codexChildEnv,
  codexCodeProfile,
  codexCodeThreadConfig,
  codexDenyOverlaps,
  codexExtraDeny,
  codexOwnerPs,
  codexDeniedIds,
  codexSelfTest,
  codexThreadBody,
  codexWindowsReadiness,
  createBridge,
  createCodexFolderGuard,
  endCodexTurnLeftovers,
  endCodexProcesses,
  listCodexSandboxProcesses,
  createCodexGate,
  CODEX_PART2_WAIT_MS,
  createCodexLeftoverSettler,
  CODEX_LEFTOVERS_MSG,
  CODEX_LEFTOVERS_STILL_MSG,
  CODEX_LEFTOVERS_WAIT_MSG,
  ensureCodexTopNames,
  quarantineNewToolNames,
  resetCodexSelfTestCache,
  scanCodexFolder,
  writeFileAtomicSync,
  listProcs,
  ownProcStart,
  parseWinProcs,
  resolveThroughLinks,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 40000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";
/** S-WIN2d-9 B12: on a faked win32 the self-test asks icacls for the rules of its private folder; this stand-in answers "only the user, SYSTEM and Administrators" for every folder and records nothing. */
const PRIVATE_ICACLS = async (_f, a) => ({ code: 0, stdout: a.length === 1 ? `${a[0]} B\\u:(OI)(CI)(F)\n  NT AUTHORITY\\SYSTEM:(OI)(CI)(F)\n  BUILTIN\\Administrators:(OI)(CI)(F)\n\nSuccessfully processed 1 files; Failed processing 0 files\n` : "" });
const PRIVATE_ENV = { USERNAME: "u", USERDOMAIN: "B", SystemRoot: "C:\\Windows" };
const WIN = process.platform === "win32";
// L4 times real PowerShell and needs a quiet machine. On CI it runs only in its own workflow step (GILB_L4_ALONE=1);
// in "All the other test files" it is skipped. Off CI on Windows (a developer run) it always runs.
const L4_RUNS = WIN && (!process.env.CI || process.env.GILB_L4_ALONE === "1");
/** The stand-in and the host's posix folders: these tests run on Apple and Linux (a Windows host's own behaviour is the probe run's). */
// S-FREE-3 A9: a block whose re-check passes in full no longer refuses the turn: before() says ok and the guard carries the note once.
const ranWithNote = (r) => { expect(r.ok, JSON.stringify(r).slice(0, 200)).toBe(true); expect(r.guard.notes).toContain(CODEX_CHECK_AGAIN_NOTE); };
const itNoWin = WIN ? it.skip : it;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const real = (p) => fs.realpathSync.native(p);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const fakeKeep = (env) => Object.keys(env).filter((n) => n.startsWith("FAKE_CODEX_"));
const tmpDir = (tag) => real(fs.mkdtempSync(path.join(os.tmpdir(), `w2b-${tag}-`)));
const put = (p, text = "x") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const text = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };

// ---------------------------------------------------------------- the exact words
describe("S-WIN2b E: the words and the version", () => {
  it("the build is 0.10.10 and the two new sentences are exactly as decided", () => {
    expect(BRIDGE_BUILD).toBe("0.10.10");
    expect(CODEX_WIN_SETUP_MSG).toBe("Codex code turns on Windows need a one-time setup first. Open PowerShell with \"Run as administrator\", run: codex sandbox setup --elevated --current-user, then send your message again. Chat on Codex works without it.");
    expect(CODEX_WIN_STANDARD_SETUP_MSG).toBe("Codex code turns on Windows need a one-time setup by an administrator for your account. Ask an administrator to open PowerShell with \"Run as administrator\" and run once: codex sandbox setup --elevated --user <your Windows user name> --codex-home <your Codex folder>, then send your message again. Chat on Codex works without it, and Claude Code can do code turns.");
    expect(CODEX_HARDLINK_MSG).toBe("A file in this folder is a second name for a protected file outside it, so this turn was not started. Remove that file or pick another folder.");
    expect(CODEX_WIN_CODE_MSG).toContain("not available on Windows yet");
  });
  it("S-WIN2d-3 (changed in 8a and 7c): the setup sentence for an administrator names --current-user only; the standard account's names --user and --codex-home; neither has the bare old command", () => {
    expect(CODEX_WIN_SETUP_MSG).toContain("--current-user");
    expect(CODEX_WIN_SETUP_MSG).not.toContain("--user <your Windows user name>");
    expect(CODEX_WIN_STANDARD_SETUP_MSG).not.toContain("--current-user");
    expect(CODEX_WIN_STANDARD_SETUP_MSG).toContain("codex sandbox setup --elevated --user <your Windows user name> --codex-home <your Codex folder>");
    expect(CODEX_WIN_STANDARD_SETUP_MSG).not.toContain("codex sandbox setup --elevated,");
    expect(CODEX_WIN_SETUP_MSG).not.toContain("codex sandbox setup --elevated,");
  });
  it("the limits: 1 000 000 entries and 40 s for a scan (S-FREE-3 A12), exact entries 200 (Windows), 750 (macOS), 1000 (Linux), 20 000 entries in a protected folder; the Windows self-test has step 45 s and total 120 s", () => {
    expect(CODEX_SCAN_MAX_ENTRIES).toBe(1_000_000);
    expect(CODEX_SCAN_MAX_MS).toBe(40_000);
    expect(CODEX_MAX_EXACT).toEqual({ win32: 200, darwin: 750, linux: 1000 });
    expect(codexMaxExact("freebsd")).toBe(200);
    expect(CODEX_DENIED_WALK_MAX_ENTRIES).toBe(20_000);
    expect(CODEX_SELFTEST_STEP_MS_WIN).toBe(45_000);
    expect(codexThreadOpenMs("win32", true)).toBe(CODEX_SELFTEST_STEP_MS_WIN);
    expect(codexThreadOpenMs("win32", false)).toBe(20_000);
    expect(codexThreadOpenMs("darwin", true)).toBe(20_000);
    expect(codexThreadOpenMs("linux", true)).toBe(20_000);
    expect(CODEX_SELFTEST_TOTAL_MS_WIN).toBe(120_000);
  });
});

/** The profile as it was before 2026-12-18, when a code turn gained the network: without the `network` table (in the -c arguments and in the thread config). The pinned fixtures are older than that. */
function noNet(p) {
  const args = [];
  for (let i = 0; i < p.args.length; i += 2) if (!/^permissions\.[^.]+\.network=/.test(p.args[i + 1])) args.push(p.args[i], p.args[i + 1]);
  const permissions = Object.fromEntries(Object.entries(p.threadConfig.permissions).map(([k, v]) => [k, { filesystem: v.filesystem }]));
  return { ...p, args, threadConfig: { ...p.threadConfig, permissions } };
}

// ---------------------------------------------------------------- A and B: the profile per platform
describe("S-WIN2b: the profile per platform", () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "codexProfile090Darwin.json"), "utf8"));
  const WIN_IN = { name: "gilb_codex_code_0badc0de", folder: "C:\\Users\\u\\proj", home: ["C:\\Users\\u"], platform: "win32", codexHome: ["C:\\Users\\u\\.codex"] };
  const SEVEN = ["*\\**\\.git", "*\\**\\.git\\**", "*\\**\\.claude", "*\\**\\.claude\\**", "*\\**\\.codex", "*\\**\\.codex\\**", "*\\**\\.mcp.json"];

  /** The 0.9.0 darwin table without its seven nested wildcard entries (S-REBUILD-2 took them out: Codex's Mac sandbox refused removing or renaming every folder under them). */
  const withoutSeven = (fs0) => Object.fromEntries(Object.entries(fs0).filter(([k]) => !/\*\/\*\*\//.test(k)));
  itNoWin("darwin (S-REBUILD-2) is what 0.9.0 sent minus the seven nested wildcard entries: the same table in the same order, no wildcard under the folder, no Windows field", () => {
    const p = noNet(codexCodeProfile(fixture.input));
    expect(p.refused).toBeUndefined();
    expect(JSON.stringify(p.filesystem)).toBe(JSON.stringify(withoutSeven(fixture.filesystem))); // also the order of the entries
    expect(Object.keys(p.filesystem).filter((k) => /\*\/\*\*\//.test(k))).toHaveLength(0);
    expect(p.args.join(" ")).not.toContain("*/**/");
    expect(p.denied).toEqual(fixture.denied);
    expect(p.threadConfig.windows).toBeUndefined();
    expect(p.threadConfig.projects).toEqual(fixture.threadConfig.projects);
    expect(p.nested).toBe(0);
    expect(p.args.join(" ")).not.toContain("windows.sandbox");
  });
  itNoWin("darwin takes the list of nested names as exact read entries, as linux does (S-REBUILD-2)", () => {
    const p = noNet(codexCodeProfile({ ...fixture.input, nestedTools: ["a/.git", "b/.claude"] }));
    expect(p.nested).toBe(2);
    expect(p.filesystem[`${fixture.input.folder}/a/.git`]).toBe("read");
    expect(p.filesystem[`${fixture.input.folder}/b/.claude`]).toBe("read");
    expect(Object.keys(p.filesystem).filter((k) => /\*\/\*\*\//.test(k))).toHaveLength(0);
  });

  it("win32 sends the elevated sandbox in both carriers (the -c arguments and the thread config), never `unelevated`", () => {
    const p = codexCodeProfile({ ...WIN_IN, nestedTools: [] });
    expect(p.refused).toBeUndefined();
    expect(p.args.slice(-2)).toEqual(["-c", "windows.sandbox=\"elevated\""]);
    expect(p.threadConfig.windows).toEqual({ sandbox: "elevated" });
    expect(JSON.stringify(p)).not.toContain("unelevated");
    const body = codexThreadBody({ cwd: WIN_IN.folder, profile: p, names: [], gilbUrl: "http://127.0.0.1:1/mcp/a/b", instructions: { developerInstructions: "x" } });
    expect(body.config.windows).toEqual({ sandbox: "elevated" });
    expect(codexCodeThreadConfig(p).windows).toEqual({ sandbox: "elevated" });
  });
  itNoWin("linux and darwin never carry a Windows setting", () => {
    const lin = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: "/gilb-w2b-fixture/proj", home: ["/gilb-w2b-fixture/home"], platform: "linux", codexHome: ["/gilb-w2b-fixture/home/.codex"], nestedTools: ["a/.git"] });
    expect(lin.refused).toBeUndefined();
    expect(lin.args.join(" ")).not.toContain("windows");
    expect(lin.threadConfig.windows).toBeUndefined();
  });

  itNoWin("win32 and linux have none of the seven nested patterns and an exact `read` entry for each nested tool name, in each spelling of the folder; the top names keep theirs", () => {
    const names = ["a/.git", "b/c/.claude", "b/c/.codex", "d/.mcp.json", "e/.CLAUDE"];
    const w = codexCodeProfile({ ...WIN_IN, nestedTools: names });
    for (const g of SEVEN) expect(w.filesystem[`C:\\Users\\u\\proj\\${g}`]).toBeUndefined();
    expect(Object.keys(w.filesystem).filter((k) => k.includes("*") && k.startsWith("C:\\Users\\u\\proj"))).toEqual([]);
    for (const n of names) expect(w.filesystem[`C:\\Users\\u\\proj\\${n.replace(/\//g, "\\")}`]).toBe("read");
    for (const t of [".claude", ".codex", ".mcp.json"]) expect(w.filesystem[`C:\\Users\\u\\proj\\${t}`]).toBe("read");
    expect(w.nested).toBe(names.length);
    const l = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: "/gilb-w2b-fixture/proj", home: ["/gilb-w2b-fixture/home"], platform: "linux", codexHome: ["/gilb-w2b-fixture/home/.codex"], nestedTools: names });
    expect(Object.keys(l.filesystem).filter((k) => /\*\/\*\*\//.test(k))).toEqual([]);
    for (const n of names) expect(l.filesystem[`/gilb-w2b-fixture/proj/${n}`]).toBe("read");
    for (const t of [".claude", ".codex", ".mcp.json"]) expect(l.filesystem[`/gilb-w2b-fixture/proj/${t}`]).toBe("read");
  });

  itNoWin("too many nested names, or a name the profile cannot hold, refuses the turn with a sentence", () => {
    const many = Array.from({ length: codexMaxExact(WIN_IN.platform) + 1 }, (_, n) => `d${n}/.claude`);
    expect(codexCodeProfile({ ...WIN_IN, nestedTools: many }).refused).toBe(CODEX_SCAN_TOO_MANY_MSG);
    for (const odd of ["a[1]/.claude", "a*/.git", "a?/.claude", "a{x}/.codex", "a\"b/.claude"]) {
      expect(codexCodeProfile({ ...WIN_IN, nestedTools: [odd] }).refused, odd).toBe(CODEX_NESTED_ODD_MSG);
    }
    expect(codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: "/gilb-w2b-fixture/proj", home: ["/gilb-w2b-fixture/home"], platform: "linux", codexHome: ["/gilb-w2b-fixture/home/.codex"], nestedTools: ["a\\b/.claude"] }).refused).toBe(CODEX_NESTED_ODD_MSG);
  });

  it("the entries stay out of the command line when they would make it too long: the thread config (no command-line limit) carries all of them, and the arguments the base profile", () => {
    const names = Array.from({ length: 195 }, (_, n) => `some-longer-folder-name-number-${n}-with-a-much-longer-tail-so-the-line-is-long-enough-to-matter/deeper/.claude`);
    const p = codexCodeProfile({ ...WIN_IN, nestedTools: names });
    expect(p.refused).toBeUndefined();
    expect(p.nestedThreadOnly).toBe(true);
    expect(p.args.join(" ").length).toBeLessThan(24_000);
    expect(p.args.join(" ")).not.toContain("some-longer-folder-name-number-194");
    expect(JSON.stringify(p.threadConfig)).toContain("some-longer-folder-name-number-194");
    expect(Object.keys(p.threadConfig.permissions[WIN_IN.name].filesystem).filter((k) => k.endsWith("\\deeper\\.claude"))).toHaveLength(195);
    const few = codexCodeProfile({ ...WIN_IN, nestedTools: ["a/.claude"] });
    expect(few.nestedThreadOnly).toBe(false);
    expect(few.args.join(" ")).toContain("proj\\\\a\\\\.claude");
  });
});

// ---------------------------------------------------------------- the child environment (A5)
describe("S-WIN2b A5: the Codex child keeps the person's own USERPROFILE and HOME", () => {
  it("both are kept, on Windows and elsewhere; a secret is not", () => {
    const env = { HOME: "C:\\Users\\Kai", USERPROFILE: "C:\\Users\\Kai", Path: "C:\\x", SECRET_TOKEN: "s", OPENAI_API_KEY: "k" };
    const w = codexChildEnv(env, "win32");
    expect(w.HOME).toBe("C:\\Users\\Kai");
    expect(w.USERPROFILE).toBe("C:\\Users\\Kai");
    expect(w.SECRET_TOKEN).toBeUndefined();
    expect(w.OPENAI_API_KEY).toBeUndefined();
    const p = codexChildEnv({ HOME: "/home/kai", USERPROFILE: "/x" }, "linux");
    expect(p.HOME).toBe("/home/kai");
  });
  itNoWin("the real bridge turn on win32 gives the child the person's USERPROFILE (stand-in logs the names)", async () => {
    await startBridge({ platform: "win32", env: { USERPROFILE: "C:\\Users\\RealPerson", HOME: "C:\\Users\\RealPerson" } });
    const r = await code();
    expect(r.error).toBeUndefined();
    const boots = rows().filter((x) => x.event === "boot" && x.argv.includes("app-server"));
    expect(boots.length).toBeGreaterThan(0);
    // The stand-in lists the names of its environment (not the values): the bridge's own env keeps USERPROFILE and HOME for the child, and the turn's child is one of the boots after the probe.
    for (const b of boots) expect(b.envNames).toContain("HOME"); // USERPROFILE is in the kept names of a Windows host (the unit test above); this host is not one
  });
});

// ---------------------------------------------------------------- the scan (B2) and its limits
describe("S-WIN2b B2: the scan lists every nested tool name, a file, a folder or a link, and keeps to its limits", () => {
  const scan = (folder, over = {}) => scanCodexFolder({ folder, platform: "linux", deniedIds: null, ...over });
  const ok = async (folder, over = {}) => { const r = await scan(folder, over); expect(r.ok).toBe(true); return r.scan; };

  itNoWin("finds nested .claude .codex .mcp.json .git as file, folder or link; not the top level; not inside a tool folder; a linked folder is not followed", async () => {
    const d = tmpDir("scan");
    put(path.join(d, ".claude", "settings.json")); put(path.join(d, ".git", "config")); put(path.join(d, ".mcp.json")); put(path.join(d, ".codex", "c.toml"));
    put(path.join(d, "a", ".claude", "settings.json"));
    put(path.join(d, "a", ".claude", ".claude", "deeper.json")); // inside a tool folder: covered by its parent's entry
    put(path.join(d, "b", "c", ".mcp.json"));
    put(path.join(d, "b", "c", ".git", "hooks", "pre-commit"));
    put(path.join(d, "f", ".codex")); // a FILE named .codex
    fs.mkdirSync(path.join(d, "g")); fs.symlinkSync(path.join(d, "a"), path.join(d, "g", ".claude")); // a link named .claude
    fs.mkdirSync(path.join(d, "h")); fs.symlinkSync(path.join(d, "a"), path.join(d, "h", "linked")); // a link to a folder that holds a .claude: not followed
    put(path.join(d, "i", ".gitignore")); put(path.join(d, "i", "x.git")); put(path.join(d, "i", "claude", "x")); // look-alikes are not tool names
    const sc = await ok(d);
    const got = Object.fromEntries(sc.nested.map((n) => [n.rel, n.kind]));
    expect(got).toEqual({ "a/.claude": "dir", "b/c/.mcp.json": "file", "b/c/.git": "dir", "f/.codex": "file", "g/.claude": "link" });
    expect(sc.nested.every((n) => /^[0-9]+:[0-9]+$/.test(n.id))).toBe(true);
    await removeTestDir(d);
  });

  itNoWin("names are exact on linux, and without regard to case or a trailing dot or space on win32", async () => {
    const d = tmpDir("case");
    put(path.join(d, "a", ".CLAUDE", "s.json")); put(path.join(d, "b", ".Git", "config"));
    const lin = await ok(d);
    expect(lin.nested).toEqual([]);
    const w = await scan(d, { platform: "win32" });
    expect(w.ok && w.scan.nested.map((n) => n.rel).sort()).toEqual(["a/.CLAUDE", "b/.Git"]);
    await removeTestDir(d);
  });

  itNoWin("darwin lists the nested names too (S-REBUILD-2), in any letter case", async () => {
    const d = tmpDir("dar");
    put(path.join(d, "a", ".claude", "s.json"));
    put(path.join(d, "b", ".GIT", "config"));
    put(path.join(d, "c", ".Claude", "s.json"));
    const r = await scan(d, { platform: "darwin" });
    expect(r.ok && r.scan.nested.map((n) => n.rel).sort()).toEqual(["a/.claude", "b/.GIT", "c/.Claude"]);
    await removeTestDir(d);
  });

  // ---- S-FREE-3 A12: very large folders: the limits are 1,000,000 entries and 40 s; a refusal names the part of the folder that holds the most ----
  it("S-FREE-3 A12 a: the scan limits are 1,000,000 entries and 40 seconds", () => {
    expect(CODEX_SCAN_MAX_ENTRIES).toBe(1_000_000);
    expect(CODEX_SCAN_MAX_MS).toBe(40_000);
  });
  itNoWin("S-FREE-3 A12 b: a scan that stops for count or time names the top-level folder with the most entries so far (control characters made visible)", async () => {
    const d = tmpDir("largest");
    for (let n = 0; n < 80; n++) put(path.join(d, "big", `s${n % 5}`, `f${n}.txt`));
    for (let n = 0; n < 3; n++) put(path.join(d, "small", `f${n}.txt`));
    for (let n = 0; n < 40; n++) put(path.join(d, "tab\tname", `f${n}.txt`));
    const all = await scan(d);
    expect(all.ok).toBe(true);
    const e = await scan(d, { maxEntries: all.scan.entries - 1 }); // the last folder read goes over, and is counted
    expect(e.ok).toBe(false); expect(e.kind).toBe("entries");
    expect(e.largest).toEqual({ name: "big", count: 85 }); // 5 sub-folders and 80 files
    let t = 0;
    const tm = await scan(d, { now: () => (t += 10_000), maxMs: 35_000 }); // the fourth look at the clock is over the limit
    expect(tm.ok).toBe(false); expect(tm.kind).toBe("time");
    expect(tm.largest?.name).toBeTruthy();
    // only the tab folder is left: its name is shown with the tab written out
    fs.rmSync(path.join(d, "big"), { recursive: true }); fs.rmSync(path.join(d, "small"), { recursive: true });
    const only = await scan(d, { maxEntries: 20 });
    expect(only.largest).toEqual({ name: "tab\\tname", count: 40 });
    await removeTestDir(d);
  });
  it("S-FREE-3 A12 c: the sentence keeps its words and adds the largest part (rounded to the thousand above 1,000)", () => {
    expect(codexTooManyMsg()).toBe(CODEX_SCAN_TOO_MANY_MSG);
    expect(codexTooManyMsg({ name: "node_modules", count: 412_345 })).toBe(`${CODEX_SCAN_TOO_MANY_MSG} The largest part is node_modules (about 412,000 files).`);
    expect(codexTooManyMsg({ name: "x", count: 57 })).toBe(`${CODEX_SCAN_TOO_MANY_MSG} The largest part is x (57 files).`);
  });
  itNoWin("S-FREE-3 A12 d: the guard's refusal before a turn carries the largest part", async () => {
    const d = tmpDir("a12g"); const folder = path.join(d, "p");
    for (let n = 0; n < 30; n++) put(path.join(folder, "huge", `f${n}.txt`));
    put(path.join(folder, "tiny", "f.txt"));
    const g = createCodexFolderGuard({ platform: "linux", quarantineRoot: path.join(d, "q"), log: () => {}, scan: { maxEntries: 20 }, profileFor: () => ({ name: "gilb_codex_code_0badc0de", args: [] }) });
    const r = await g.before(folder, { denied: [] });
    expect(r).toEqual({ ok: false, error: `${CODEX_SCAN_TOO_MANY_MSG} The largest part is huge (30 files).` });
    await removeTestDir(d);
  });

  itNoWin("an entry limit and a time limit refuse the scan; so do more nested names than the cap", async () => {
    const d = tmpDir("caps");
    for (let n = 0; n < 30; n++) put(path.join(d, `d${n}`, "f.txt"));
    expect(await scan(d, { maxEntries: 20 })).toMatchObject({ ok: false, kind: "entries" }); // S-FREE-3 A12: may also carry `largest`
    let t = 0;
    expect(await scan(d, { now: () => (t += 10_000), maxMs: 15_000 })).toMatchObject({ ok: false, kind: "time" });
    expect((await scan(d)).ok).toBe(true);
    const e = tmpDir("many");
    for (let n = 0; n < codexMaxExact("linux") + 1; n++) fs.mkdirSync(path.join(e, `d${n}`, ".claude"), { recursive: true });
    expect(await scan(e)).toEqual({ ok: false, kind: "count" });
    await removeTestDir(d); await removeTestDir(e);
  });

  itNoWin("a name that is not text (bytes that are not UTF-8) in a folder with a tool name is refused", async () => {
    const d = tmpDir("odd");
    const parent = Buffer.concat([Buffer.from(d + "/"), Buffer.from([0xff, 0xfe, 0x41])]);
    try { fs.mkdirSync(Buffer.concat([parent, Buffer.from("/.claude")]), { recursive: true }); } catch { await removeTestDir(d); return; } // a file system that refuses such names has nothing to test
    expect(await scan(d)).toEqual({ ok: false, kind: "odd" });
    await removeTestDir(d);
  });
});

// ---------------------------------------------------------------- C: hard links
describe("S-WIN2b C: a file in the folder with a second name that is a protected file", () => {
  itNoWin("a hard link to a denied file is found by bigint dev:ino; a benign link inside the folder is not", async () => {
    const d = tmpDir("hl");
    const secret = put(path.join(d, "outside", "creds"), "SECRET");
    const folder = path.join(d, "proj"); fs.mkdirSync(folder);
    put(path.join(folder, "a", "one.txt")); fs.linkSync(path.join(folder, "a", "one.txt"), path.join(folder, "two.txt")); // benign: both names inside
    const { ids } = codexDeniedIds([secret], "linux");
    expect(ids.size).toBe(0); // a protected file with ONE name cannot have a second name in the folder
    fs.linkSync(secret, path.join(folder, "evil.txt"));
    const { ids: ids2 } = codexDeniedIds([secret], "linux");
    expect(ids2.size).toBe(1);
    const r = await scanCodexFolder({ folder, platform: "linux", deniedIds: ids2 });
    expect(r).toEqual({ ok: false, kind: "hardlink", rel: "evil.txt" });
    fs.rmSync(path.join(folder, "evil.txt"));
    expect((await scanCodexFolder({ folder, platform: "linux", deniedIds: ids2 })).ok).toBe(true);
    await removeTestDir(d);
  });

  itNoWin("the files inside a denied folder and a pattern entry count; a symlink entry is followed, a symlink inside a denied folder is not", async () => {
    const d = tmpDir("hld");
    const home = path.join(d, "home"); fs.mkdirSync(home);
    put(path.join(home, ".claude-work", "projects", "x", "log.txt"), "LOG");
    put(path.join(home, ".ssh", "id"), "KEY");
    const folder = path.join(d, "proj"); fs.mkdirSync(folder);
    fs.linkSync(path.join(home, ".claude-work", "projects", "x", "log.txt"), path.join(folder, "log-link.txt"));
    const viaPattern = codexDeniedIds([path.join(home, ".claude*"), path.join(home, ".claude*", "**")], "linux").ids;
    expect(viaPattern.size).toBe(1);
    expect(await scanCodexFolder({ folder, platform: "linux", deniedIds: viaPattern })).toEqual({ ok: false, kind: "hardlink", rel: "log-link.txt" });
    // A denied entry that is a link to a file: its target is what is protected.
    fs.symlinkSync(path.join(home, ".ssh", "id"), path.join(home, "key-link"));
    fs.linkSync(path.join(home, ".ssh", "id"), path.join(folder, "key-copy"));
    const viaLink = codexDeniedIds([path.join(home, "key-link")], "linux").ids;
    expect(viaLink.size).toBe(1);
    expect((await scanCodexFolder({ folder, platform: "linux", deniedIds: viaLink })).ok).toBe(false);
    await removeTestDir(d);
  });

  itNoWin("a protected folder over its entry limit is looked at only up to it, and says so", () => {
    const d = tmpDir("hlcut");
    for (let n = 0; n < 30; n++) put(path.join(d, "p", `f${n}.txt`));
    const r = codexDeniedIds([path.join(d, "p")], "linux", { maxEntries: 10 });
    expect(r.cut).toBe(1);
  });

  it("ids above 2^53 are compared as bigint: the id one below does not hit, the id itself does; ino 0 with a second name is a hit (cannot be compared)", async () => {
    const d = tmpDir("big");
    put(path.join(d, "f.txt"));
    const BIG = 2n ** 60n + 12345n;
    const fake = (ino, nlink = 2n) => ({ isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false, nlink, ino, dev: 77n, birthtimeNs: 1n });
    expect(Number(BIG)).toBe(Number(BIG + 1n)); // a Number could not tell these two apart
    const ids = new Set([`77:${BIG}`]);
    const one = (ino, nlink) => scanCodexFolder({ folder: d, platform: "linux", deniedIds: ids, lstat: (p) => (String(p).endsWith("f.txt") ? fake(ino, nlink) : fs.lstatSync(p, { bigint: true })) });
    expect((await one(BIG)).ok).toBe(false);
    expect((await one(BIG + 1n)).ok).toBe(true);
    expect((await one(BIG - 1n)).ok).toBe(true);
    expect((await one(BIG, 1n)).ok).toBe(true); // one name only
    expect((await one(0n)).ok).toBe(false);
    await removeTestDir(d);
  });
});

// ---------------------------------------------------------------- A4: the Windows top names
describe("S-WIN2b A4: the three top names the Windows profile needs to exist", () => {
  itNoWin("missing names are made (two folders, one file with the exact content); a name that exists in any form is left alone", () => {
    const d = tmpDir("top1");
    const r = ensureCodexTopNames(d);
    expect(r).toEqual({ created: [".claude", ".codex", ".mcp.json"] });
    expect(fs.statSync(path.join(d, ".claude")).isDirectory()).toBe(true);
    expect(fs.readdirSync(path.join(d, ".claude"))).toEqual([]);
    expect(fs.statSync(path.join(d, ".codex")).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(d, ".mcp.json"), "utf8")).toBe(CODEX_TOP_MCP_CONTENT);
    expect(CODEX_TOP_MCP_CONTENT).toBe("{\"mcpServers\":{}}\n");
    expect(JSON.parse(CODEX_TOP_MCP_CONTENT)).toEqual({ mcpServers: {} });
    expect(ensureCodexTopNames(d)).toEqual({ created: [] });
  });
  itNoWin("exists as a file, a folder, a link, or a link that leads nowhere: nothing is made over it", () => {
    const d = tmpDir("top2");
    put(path.join(d, ".claude"), "I am a file");
    fs.mkdirSync(path.join(d, ".mcp.json")); // a folder named like the file
    fs.symlinkSync(path.join(d, "nowhere"), path.join(d, ".codex")); // a link that leads nowhere
    const r = ensureCodexTopNames(d);
    expect(r).toEqual({ created: [] });
    expect(text(path.join(d, ".claude"))).toBe("I am a file");
    expect(fs.lstatSync(path.join(d, ".mcp.json")).isDirectory()).toBe(true);
    expect(fs.lstatSync(path.join(d, ".codex")).isSymbolicLink()).toBe(true);
    expect(exists(path.join(d, "nowhere"))).toBe(false);
  });
  itNoWin("when a name cannot be made the answer says which and nothing is half done silently", () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return; // root can write anywhere
    const d = tmpDir("top3");
    fs.chmodSync(d, 0o500);
    try {
      expect(ensureCodexTopNames(d)).toEqual({ failed: ".claude" });
    } finally { fs.chmodSync(d, 0o700); }
  });
});

// ---------------------------------------------------------------- B3: the quarantine
describe("S-WIN2b B3: new nested tool names are moved out after the turn", () => {
  const q = async (folder, before, root, over = {}) => quarantineNewToolNames({ folder, platform: "linux", before, root, stamp: "STAMP", ...over });
  const scanOf = async (folder) => { const r = await scanCodexFolder({ folder, platform: "linux", deniedIds: null }); expect(r.ok).toBe(true); return r.scan; };

  itNoWin("a new name is moved with its path kept; the old ones, a new .git and the person's other files stay; nothing is deleted", async () => {
    const d = tmpDir("q1"); const folder = path.join(d, "p"); const root = path.join(d, "q");
    put(path.join(folder, "old", ".claude", "settings.json"), "PRE");
    const before = await scanOf(folder);
    put(path.join(folder, "new", ".claude", "settings.json"), "EVIL");
    put(path.join(folder, "new", ".mcp.json"), "EVIL2");
    put(path.join(folder, "deep", "er", ".codex", "config.toml"), "EVIL3");
    put(path.join(folder, "repo", ".git", "hooks", "pre-commit"), "GITHOOK"); // decision K: left alone
    put(path.join(folder, "plain.txt"), "mine");
    const r = await q(folder, before, root);
    expect(r.ok).toBe(true);
    expect(r.moved.map((m) => m.rel).sort()).toEqual(["deep/er/.codex", "new/.claude", "new/.mcp.json"]);
    expect(r.failed).toEqual([]);
    expect(r.dir).toBe("STAMP");
    expect(text(path.join(root, "STAMP", "new", ".claude", "settings.json"))).toBe("EVIL");
    expect(text(path.join(root, "STAMP", "deep", "er", ".codex", "config.toml"))).toBe("EVIL3");
    expect(text(path.join(root, "STAMP", "new", ".mcp.json"))).toBe("EVIL2");
    expect(exists(path.join(folder, "new", ".claude"))).toBe(false);
    expect(text(path.join(folder, "old", ".claude", "settings.json"))).toBe("PRE");
    expect(text(path.join(folder, "repo", ".git", "hooks", "pre-commit"))).toBe("GITHOOK");
    expect(text(path.join(folder, "plain.txt"))).toBe("mine");
    await removeTestDir(d);
  });

  itNoWin("the parent is renamed away and a fresh .claude is made at the old path: the fresh one and the ones that moved with the parent are all moved out; the same name at the same path is NOT taken for the old one", async () => {
    const d = tmpDir("q2"); const folder = path.join(d, "p"); const root = path.join(d, "q");
    put(path.join(folder, "sub", ".claude", "settings.json"), "PRE");
    put(path.join(folder, "sub", ".mcp.json"), "PREMCP");
    const before = await scanOf(folder);
    fs.renameSync(path.join(folder, "sub"), path.join(folder, "sub-old"));
    put(path.join(folder, "sub", ".claude", "settings.json"), "EVIL");
    const r = await q(folder, before, root);
    expect(r.ok).toBe(true);
    expect(r.moved.map((m) => m.rel).sort()).toEqual(["sub-old/.claude", "sub-old/.mcp.json", "sub/.claude"]);
    expect(exists(path.join(folder, "sub", ".claude"))).toBe(false);
    expect(exists(path.join(folder, "sub-old", ".claude"))).toBe(false);
    expect(text(path.join(root, "STAMP", "sub", ".claude", "settings.json"))).toBe("EVIL");
    expect(text(path.join(root, "STAMP", "sub-old", ".claude", "settings.json"))).toBe("PRE"); // nothing is lost
    await removeTestDir(d);
  });

  itNoWin("a link named .claude is moved as a link and never followed; what it points at is untouched", async () => {
    const d = tmpDir("q3"); const folder = path.join(d, "p"); const root = path.join(d, "q");
    const target = put(path.join(d, "outside", "important.txt"), "KEEP");
    fs.mkdirSync(path.join(folder, "x"), { recursive: true });
    const before = await scanOf(folder);
    fs.symlinkSync(path.join(d, "outside"), path.join(folder, "x", ".claude"));
    const r = await q(folder, before, root);
    expect(r.ok).toBe(true);
    expect(r.moved).toEqual([{ rel: "x/.claude", kind: "link" }]);
    expect(exists(path.join(folder, "x", ".claude"))).toBe(false);
    expect(fs.lstatSync(path.join(root, "STAMP", "x", ".claude")).isSymbolicLink()).toBe(true);
    expect(text(target)).toBe("KEEP");
    await removeTestDir(d);
  });

  itNoWin("an entry that changed kind at the same path (a folder became a link) is new", async () => {
    const d = tmpDir("q4"); const folder = path.join(d, "p"); const root = path.join(d, "q");
    fs.mkdirSync(path.join(folder, "s", ".claude"), { recursive: true });
    const before = await scanOf(folder);
    fs.rmSync(path.join(folder, "s", ".claude"), { recursive: true });
    fs.symlinkSync(d, path.join(folder, "s", ".claude"));
    const r = await q(folder, before, root);
    expect(r.moved).toEqual([{ rel: "s/.claude", kind: "link" }]);
    await removeTestDir(d);
  });

  itNoWin("a scan that cannot finish is reported, not guessed", async () => {
    const d = tmpDir("q5"); const folder = path.join(d, "p"); const root = path.join(d, "q");
    for (let n = 0; n < 30; n++) put(path.join(folder, `d${n}`, "f.txt"));
    const before = await scanOf(folder);
    expect(await q(folder, before, root, { maxEntries: 10 })).toEqual({ ok: false, kind: "entries" });
    expect(exists(root)).toBe(false);
    await removeTestDir(d);
  });

  itNoWin("the folder guard: a post-turn scan that cannot finish marks the folder, the next turn there goes on with a note (and the scan runs again), then the one after goes; the mark survives a new guard (a restart)", async () => {
    const d = tmpDir("g1"); const folder = path.join(d, "p"); const root = path.join(d, "q");
    for (let n = 0; n < 6; n++) put(path.join(folder, `d${n}`, "f.txt"));
    const log = [];
    const mk = (scan) => createCodexFolderGuard({ platform: "linux", quarantineRoot: root, log: (l) => log.push(l), scan, profileFor: (f, nested) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")], nestedTools: nested }) });
    const base = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")] });
    let g = mk({ maxEntries: 20 });
    const b = await g.before(folder, base);
    expect(b.ok).toBe(true);
    b.guard.started = true;
    for (let n = 0; n < 30; n++) put(path.join(folder, "more", `f${n}.txt`)); // the turn made many files: the walk after it goes over the limit
    const notes = await g.after(b.guard);
    expect(notes.join(" ")).toContain("could not finish checking this folder");
    expect(g.blocked(folder)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(root, "blocked.json"), "utf8"))).toHaveProperty(folder);
    g = mk({ maxEntries: 1000 }); // a restart: a new guard reads the mark from the file
    expect(g.blocked(folder)).toBe(true);
    const again = await g.before(folder, base);
    ranWithNote(again);
    expect(g.blocked(folder)).toBe(false);
    expect((await g.before(folder, base)).ok).toBe(true);
    await removeTestDir(d);
  });
});

// ---- S-FREE-3 A9: a check after the last turn that could not finish no longer refuses the next turn when the check before it passes in full ----
describe("S-FREE-3 A9: a blocked folder whose re-check passes goes on, with a note", () => {
  for (const platform of ["linux", "win32"]) {
    itNoWin(`${platform}: the re-check passes: the turn goes on with the note once; the re-check fails: refused as before and the block stays`, async () => {
      const d = tmpDir(`a9-${platform}`); const folder = path.join(d, "p"); put(path.join(folder, "a.txt"));
      const mk = (scan) => createCodexFolderGuard({ platform, quarantineRoot: path.join(d, "q"), log: () => {}, scan, profileFor: () => ({ name: "gilb_codex_code_0badc0de", args: [] }) });
      const base = { denied: [] };
      const g = mk();
      g.block(folder, "time");
      const first = await g.before(folder, base);
      ranWithNote(first);
      expect(g.blocked(folder)).toBe(false);
      const second = await g.before(folder, base);
      expect(second.ok).toBe(true);
      expect(second.guard.notes).not.toContain(CODEX_CHECK_AGAIN_NOTE);
      // the re-check cannot finish (too many entries): the refusal is the scan's, the block stays, no note
      for (let n = 0; n < 10; n++) put(path.join(folder, `d${n}`, "f.txt"));
      const small = mk({ maxEntries: 5 });
      small.block(folder, "time");
      const bad = await small.before(folder, base);
      expect(bad.ok).toBe(false);
      expect(bad.error.split("\n\n")[0].startsWith(CODEX_SCAN_TOO_MANY_MSG)).toBe(true); // S-FREE-3 A12: the largest part may follow
      expect(small.blocked(folder)).toBe(true);
      await removeTestDir(d);
    });
  }
});

describe("S-REBUILD-2: the folder guard on darwin does what it does on linux", () => {
  const mk = (d, root) => createCodexFolderGuard({ platform: "darwin", quarantineRoot: root, log: () => {}, profileFor: (f, nested) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: "darwin", codexHome: [path.join(d, "h", ".codex")], nestedTools: nested }) });
  itNoWin("before: the profile holds an exact entry for each nested tool name; after: a new nested .claude is moved to the quarantine and the person is told; a later one made by a leftover process is moved before the next turn (the 4b record)", async () => {
    const d = tmpDir("gd"); const folder = path.join(d, "p"); const root = path.join(d, "q");
    put(path.join(folder, "a", ".claude", "s.json"), "A"); put(path.join(folder, "x.txt"));
    const g = mk(d, root);
    const base = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: "darwin", codexHome: [path.join(d, "h", ".codex")] });
    const b = await g.before(folder, base);
    expect(b.ok).toBe(true);
    expect(b.profile.filesystem[path.join(folder, "a", ".claude")]).toBe("read");
    expect(Object.keys(b.profile.filesystem).filter((k) => /\*\/\*\*\//.test(k))).toHaveLength(0);
    b.guard.started = true;
    put(path.join(folder, "n", ".claude", "s.json"), "EVIL"); // made during the turn
    const notes = await g.after(b.guard);
    expect(notes.join(" ")).toContain("moved out of it into the bridge's quarantine folder");
    expect(exists(path.join(folder, "n", ".claude"))).toBe(false);
    expect(exists(path.join(folder, "a", ".claude", "s.json"))).toBe(true);
    // a program that outlived the turn makes one later: the next before() finds it new against the record and moves it out
    put(path.join(folder, "late", ".codex", "config.toml"), "EVIL");
    const b2 = await mk(d, root).before(folder, base);
    expect(b2.ok).toBe(true);
    expect(b2.guard.notes.join(" ")).toContain("appeared in this folder after the last Codex code turn");
    expect(exists(path.join(folder, "late", ".codex"))).toBe(false);
    await removeTestDir(d);
  });
});

// ---------------------------------------------------------------- S-WIN2c: files that are also stored outside the folder
describe("S-WIN2c 1: a file in the folder with a name outside it is a shared file and gets an exact read entry on every platform", () => {
  const NO_DENIED = new Set();
  itNoWin("the scan lists every in-folder name of a file that has more names than the walk found; a file whose names are all inside is not shared", async () => {
    const d = tmpDir("sh1");
    const out = put(path.join(d, "outside", "o.txt"), "OUT");
    const folder = path.join(d, "proj"); fs.mkdirSync(folder);
    fs.linkSync(out, path.join(folder, "n1.txt")); fs.linkSync(out, path.join(folder, "n2.txt"));
    put(path.join(folder, "a.txt"), "A"); fs.linkSync(path.join(folder, "a.txt"), path.join(folder, "b.txt"));
    put(path.join(folder, "plain.txt"), "P");
    for (const platform of ["linux", "darwin", "win32"]) {
      const r = await scanCodexFolder({ folder, platform, deniedIds: NO_DENIED });
      expect(r.ok, platform).toBe(true);
      expect(r.scan.shared.sort(), platform).toEqual(["n1.txt", "n2.txt"]);
    }
    // After a turn (deniedIds null) the hard-link look is off and the list is empty.
    const after = await scanCodexFolder({ folder, platform: "linux", deniedIds: null });
    expect(after.ok && after.scan.shared).toEqual([]);
    await removeTestDir(d);
  });

  itNoWin("a file with a third name that is nowhere in the folder (nlink 3, two names inside) is shared; ids above 2^53 are grouped as bigint and a near-miss id is a different file", async () => {
    const d = tmpDir("sh2");
    put(path.join(d, "x1")); put(path.join(d, "x2")); put(path.join(d, "x3")); put(path.join(d, "x4"));
    const BIG = 2n ** 60n + 7n;
    const fake = (ino, nlink) => ({ isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false, nlink, ino, dev: 9n, birthtimeNs: 1n });
    const table = { x1: fake(BIG, 3n), x2: fake(BIG, 3n), x3: fake(BIG + 1n, 2n), x4: fake(BIG + 1n, 2n) };
    const lstat = (p) => { const n = path.basename(p.toString()); return table[n] ?? fs.lstatSync(p, { bigint: true }); };
    expect(Number(BIG)).toBe(Number(BIG + 1n));
    const r = await scanCodexFolder({ folder: d, platform: "linux", deniedIds: NO_DENIED, lstat });
    expect(r.ok && r.scan.shared.sort()).toEqual(["x1", "x2"]); // BIG: 3 names, 2 inside; BIG+1: 2 names, both inside, so not shared (a Number could not tell the two ids apart)
    // ino 0: cannot be grouped, each name with a second name is shared on its own.
    const z = { x1: fake(0n, 2n), x2: fake(0n, 2n), x3: fake(5n, 1n), x4: fake(6n, 1n) };
    const r2 = await scanCodexFolder({ folder: d, platform: "linux", deniedIds: NO_DENIED, lstat: (p) => z[path.basename(p.toString())] ?? fs.lstatSync(p, { bigint: true }) });
    expect(r2.ok && r2.scan.shared.sort()).toEqual(["x1", "x2"]);
    await removeTestDir(d);
  });

  itNoWin("a link to a protected file is still refused (not turned into an entry)", async () => {
    const d = tmpDir("sh3");
    const secret = put(path.join(d, "codex-home", "auth.json"), "SECRET");
    const folder = path.join(d, "proj"); fs.mkdirSync(folder); fs.linkSync(secret, path.join(folder, "link.txt"));
    const { ids } = codexDeniedIds([secret], "linux");
    expect(await scanCodexFolder({ folder, platform: "darwin", deniedIds: ids })).toEqual({ ok: false, kind: "hardlink", rel: "link.txt" });
    await removeTestDir(d);
  });

  itNoWin("the profile gives every shared name an exact read entry on darwin (the 0.9.0 table minus its seven wildcard entries stays without them; the fixture holds posix paths)", () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "codexProfile090Darwin.json"), "utf8"));
    const none = noNet(codexCodeProfile({ ...fixture.input, sharedFiles: [] }));
    expect(JSON.stringify(none.filesystem)).toBe(JSON.stringify(Object.fromEntries(Object.entries(fixture.filesystem).filter(([k]) => !/\*\/\*\*\//.test(k)))));
    const p = codexCodeProfile({ ...fixture.input, sharedFiles: ["lnk/f1.txt", "n2.txt"] });
    expect(p.shared).toBe(2);
    expect(p.filesystem[`${fixture.input.folder}/lnk/f1.txt`]).toBe("read");
    expect(p.filesystem[`${fixture.input.folder}/n2.txt`]).toBe("read");
    const want = { ...Object.fromEntries(Object.entries(fixture.filesystem).filter(([k]) => !/\*\/\*\*\//.test(k))), [`${fixture.input.folder}/lnk/f1.txt`]: "read", [`${fixture.input.folder}/n2.txt`]: "read" };
    expect(Object.keys(p.filesystem).sort()).toEqual(Object.keys(want).sort());
  });
  it("the profile gives every shared name an exact read entry on win32 too, listed once with a tool name", () => {
    const w = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: "C:\\Users\\u\\proj", home: ["C:\\Users\\u"], platform: "win32", codexHome: ["C:\\Users\\u\\.codex"], nestedTools: ["a/.claude"], sharedFiles: ["a/.claude", "x/y.txt"] });
    expect(w.filesystem["C:\\Users\\u\\proj\\x\\y.txt"]).toBe("read");
    expect(w.shared).toBe(2);
    expect(w.nested).toBe(0); // a name that is a tool name and shared is listed once, and counted as shared
    expect(Object.keys(w.filesystem).filter((k) => k.endsWith("\\.claude") && k.includes("\\a\\"))).toHaveLength(1);
  });

  it("over the cap the turn is refused with the shared-files sentence (and a tool-names-only list over it keeps the older sentence)", () => {
    const WIN_IN = { name: "gilb_codex_code_0badc0de", folder: "C:\\Users\\u\\proj", home: ["C:\\Users\\u"], platform: "win32", codexHome: ["C:\\Users\\u\\.codex"] };
    const many = Array.from({ length: 11 }, (_, n) => `l/f${n}.txt`);
    expect(codexCodeProfile({ ...WIN_IN, sharedFiles: many, maxExact: 10 }).refused).toBe(CODEX_SHARED_FILES_MSG);
    expect(codexCodeProfile({ ...WIN_IN, sharedFiles: many.slice(0, 10), maxExact: 10 }).refused).toBeUndefined();
    expect(CODEX_SHARED_FILES_MSG).toBe("This folder has more files that are also stored outside it (hard links, as pnpm and local git clones make) than the bridge can protect in one turn, so this turn was not started. Pick a smaller folder or use Claude Code.");
  });

  itNoWin("the guard puts the shared names in the profile (darwin too) and refuses over the cap; the scan sees them in a real folder", async () => {
    const d = tmpDir("sh4");
    const out = put(path.join(d, "outside", "o.txt"), "OUT");
    const folder = path.join(d, "proj"); fs.mkdirSync(folder);
    for (let n = 0; n < 6; n++) fs.linkSync(out, path.join(folder, `l${n}.txt`)) ;
    // 6 names of one file, nlink 7 (the outside name): shared
    const mk = (platform, maxExact) => createCodexFolderGuard({ platform, quarantineRoot: path.join(d, "q"), log: () => {}, scan: { maxExact }, profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform, codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh, maxExact }) });
    const base = (platform) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform, codexHome: [path.join(d, "h", ".codex")] });
    for (const platform of ["darwin", "linux"]) {
      const b = await mk(platform, 100).before(folder, base(platform));
      expect(b.ok, platform).toBe(true);
      for (let n = 0; n < 6; n++) expect(b.profile.filesystem[path.join(folder, `l${n}.txt`)], platform).toBe("read");
      expect(b.profile.shared).toBe(6);
      const over = await mk(platform, 5).before(folder, base(platform));
      expect(over, platform).toEqual({ ok: false, error: CODEX_SHARED_FILES_MSG });
    }
    await removeTestDir(d);
  });
});

// ---------------------------------------------------------------- S-WIN2c: a walk that cannot read a folder is not ok
describe("S-WIN2c 2: a folder the walk cannot read is not an empty folder", () => {
  const root = typeof process.getuid === "function" && process.getuid() === 0;
  itNoWin("before a turn: refused naming the path; after a turn: the folder is blocked and the person is told the path; the next turn is refused as designed", async () => {
    if (root) return; // root reads everything
    const d = tmpDir("unr"); const folder = path.join(d, "proj"); const qroot = path.join(d, "q");
    put(path.join(folder, "sub", "x", ".claude", "settings.json"), "PRE");
    fs.chmodSync(path.join(folder, "sub"), 0);
    try {
      const pre = await scanCodexFolder({ folder, platform: "linux", deniedIds: new Set() });
      expect(pre).toEqual({ ok: false, kind: "unreadable", rel: "sub" });
      const post = await scanCodexFolder({ folder, platform: "linux", deniedIds: null });
      expect(post).toEqual({ ok: false, kind: "unreadable", rel: "sub" });
      expect(codexUnreadableMsg("sub")).toBe("The bridge could not look inside the folder \"sub\" in it, so this turn was not started. Make it readable or pick another folder.");
      // the guard: a readable folder first, the turn "made" sub unreadable
      fs.chmodSync(path.join(folder, "sub"), 0o755);
      const log = [];
      const g = createCodexFolderGuard({ platform: "linux", quarantineRoot: qroot, log: (l) => log.push(l), profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh }) });
      const base = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")] });
      const b = await g.before(folder, base); expect(b.ok).toBe(true); b.guard.started = true;
      put(path.join(folder, "sub", "x", "new", ".claude", "settings.json"), "EVIL");
      fs.chmodSync(path.join(folder, "sub"), 0);
      const notes = await g.after(b.guard);
      expect(notes.join(" ")).toContain("could not look inside \"sub\"");
      expect(g.blocked(folder)).toBe(true);
      expect((await g.before(folder, base))).toEqual({ ok: false, error: codexUnreadableMsg("sub") }); // still unreadable: refused, naming the path
      fs.chmodSync(path.join(folder, "sub"), 0o755);
      ranWithNote((await g.before(folder, base))); // readable again: goes on with a note, the mark cleared
      expect((await g.before(folder, base)).ok).toBe(true);
    } finally { try { fs.chmodSync(path.join(folder, "sub"), 0o755); } catch { /* */ } }
    await removeTestDir(d);
  });
  itNoWin("a vanished entry (ENOENT) is not an error: the walk goes on", async () => {
    const d = tmpDir("van"); put(path.join(d, "a", "f.txt"));
    const r = await scanCodexFolder({ folder: d, platform: "linux", deniedIds: new Set() });
    expect(r.ok).toBe(true);
    await removeTestDir(d);
  });
});

// ---------------------------------------------------------------- S-WIN2c: the Windows long path
describe("S-WIN2c 3: the quarantine moves the entry the walk saw (Windows long paths)", () => {
  it("codexLongPath prefixes on win32 only (and only on a real Windows host); a prefixed or other-system path is returned as it is", () => {
    expect(codexLongPath("/a/b/.claude.", "linux")).toBe("/a/b/.claude.");
    expect(codexLongPath("/a/b", "darwin")).toBe("/a/b");
    if (process.platform === "win32") {
      expect(codexLongPath("C:\\x\\sub\\.claude.", "win32")).toBe("\\\\?\\C:\\x\\sub\\.claude.");
      expect(codexLongPath("\\\\?\\C:\\x", "win32")).toBe("\\\\?\\C:\\x");
      expect(codexLongPath("\\\\srv\\sh\\x", "win32")).toBe("\\\\?\\UNC\\srv\\sh\\x");
    } else expect(codexLongPath("C:\\x", "win32")).toBe("C:\\x");
  });
});

// ---------------------------------------------------------------- the readiness gate (A2)
describe("S-WIN2b A2: windowsSandbox/readiness (the function)", () => {
  const rpcWith = (reply) => ({ request: async (method, params) => { expect(method).toBe("windowsSandbox/readiness"); expect(params).toEqual({}); if (reply instanceof Error) throw reply; return reply; } });
  it("only ready passes; every other reply, an error and no answer give the setup sentence", async () => {
    expect(await codexWindowsReadiness(rpcWith({ status: "ready" }))).toBeNull();
    for (const status of ["notConfigured", "updateRequired", "somethingNew", "", undefined, null, 7, "Ready", "ready "]) expect(await codexWindowsReadiness(rpcWith({ status })), String(status)).toBe(CODEX_WIN_SETUP_MSG);
    for (const reply of [undefined, null, "ready", ["ready"], {}, { ready: true }]) expect(await codexWindowsReadiness(rpcWith(reply)), JSON.stringify(reply)).toBe(CODEX_WIN_SETUP_MSG);
    expect(await codexWindowsReadiness(rpcWith(new Error("boom")))).toBe(CODEX_WIN_SETUP_MSG);
    expect(await codexWindowsReadiness({ request: () => new Promise(() => {}) }, 30)).toBe(CODEX_WIN_SETUP_MSG); // never answers
  }, 5000);
});

// ---------------------------------------------------------------- a bridge on the stand-in
let dir, bridge, base, secret, codexLog, lines, codeFolder, envNow;
const rows = () => (codexLog && fs.existsSync(codexLog) ? fs.readFileSync(codexLog, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const rpcs = (method) => rows().filter((r) => r.event === "rpc" && r.method === method);
const boots = () => rows().filter((r) => r.event === "boot");
const turnBoots = () => boots().filter((b) => b.argv.some((a) => /^permissions\./.test(a)));

/**
 * One bridge with the stand-in as Codex. `platform` is the codePlatform (linux or win32 on this host); `prepare(dir, folder)` sets the folder up before the start; `script` is the text of a node script the stand-in
 * runs at turn/start with the folder as its argument (what a model's commands would do).
 */
async function startBridge(extra = {}) {
  dir = tmpDir("br");
  codexLog = path.join(dir, "codex.log");
  lines = [];
  for (const n of ["codex-home", "state", "MyCode", ".ssh", "selftmp"]) fs.mkdirSync(path.join(dir, n));
  codeFolder = real(path.join(dir, "MyCode"));
  extra.prepare?.(dir, codeFolder);
  const turnScript = extra.script ? put(path.join(dir, "turn-script.mjs"), extra.script) : undefined;
  envNow = { ...process.env, FAKE_CODEX_LOG: codexLog, CODEX_HOME: path.join(dir, "codex-home"), ...(turnScript ? { FAKE_CODEX_TURN_SCRIPT: turnScript } : {}), ...(extra.env ?? {}) };
  bridge = createBridge({
    port: 0, claudeBin: FAKE_CLAUDE, codexBin: extra.codexBin ?? FAKE_CODEX,
    workspace: codeFolder, stateDir: path.join(dir, "state"), codePlatform: extra.platform ?? "linux", codeEnvExtraPrefixes: ["FAKE_"], sandboxWritableAreas: [],
    allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, log: (l) => lines.push(String(l)),
    codexSelfTest: { settleMs: 100, tmpRoot: path.join(dir, "selftmp") },
    ...((extra.platform ?? "linux") === "win32" && !extra.filesOnly ? { fullAccess: true } : {}), ...(extra.winGroups ? { winGroups: extra.winGroups } : {}), ...(extra.scan ? { codexScan: extra.scan } : {}), ...(extra.readinessMs ? { codexReadinessMs: extra.readinessMs } : {}),
    platformOpts: { codexKeepEnv: fakeKeep(envNow) }, env: envNow,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
  resetCodexSelfTestCache();
});
async function turn(extra) {
  const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }) });
  if (res.status !== 200) return { status: res.status, json: await res.json().catch(() => null), events: [] };
  const events = [];
  for (const blk of (await res.text()).split("\n\n")) {
    const e = /event: (.*)/.exec(blk)?.[1];
    const d = /data: (.*)/.exec(blk)?.[1];
    if (e && d) events.push([e, JSON.parse(d)]);
  }
  return { status: 200, events, message: events.find((e) => e[0] === "message")?.[1], error: events.find((e) => e[0] === "error")?.[1] };
}
const settle = async () => { for (let i = 0; i < 400 && rows().some((x) => x.event === "boot" && alive(x.pid)); i++) await delay(25); };
// The answer of a turn can reach the test a moment before the bridge frees the code-turn slot (the walk after the turn runs in between): a 429 CodeTurnRunning is waited out, not an answer.
const code = async (extra = {}) => { await settle(); let r; for (let i = 0; i < 60; i++) { r = await turn({ engine: "codex", mode: "code", prompt: "write it", ...extra }); if (r?.status !== 429 || r?.json?.code !== "CodeTurnRunning") break; await delay(100); } return r; };
/** The thread/start's profile table (the filesystem entries the turn was given). */
const threadFs = () => { const st = rpcs("thread/start").at(-1); const perms = st?.params?.config?.permissions ?? {}; return Object.values(perms)[0]?.filesystem ?? null; };

describe("S-WIN2b: a Codex code turn on linux (the stand-in)", () => {
  itNoWin("the thread gets an exact `read` entry for each nested tool name that exists at the start, and none of the seven patterns, no Windows setting; the top names are not made", async () => {
    await startBridge({ prepare: (d, f) => { put(path.join(f, "a", ".claude", "settings.json")); put(path.join(f, "b", "c", ".git", "HEAD")); put(path.join(f, "b", ".mcp.json")); } });
    const r = await code();
    expect(r.error).toBeUndefined();
    const table = threadFs();
    expect(table).not.toBeNull();
    for (const rel of ["a/.claude", "b/c/.git", "b/.mcp.json"]) expect(table[path.join(codeFolder, rel)]).toBe("read");
    expect(Object.keys(table).filter((k) => /\*\/\*\*\//.test(k))).toEqual([]);
    expect(JSON.stringify(rpcs("thread/start").at(-1).params.config)).not.toContain("windows");
    for (const b of boots()) expect(b.argv.join(" ")).not.toContain("windows.sandbox");
    expect(fs.readdirSync(codeFolder).filter((n) => n !== ".npm-cache").sort()).toEqual(["a", "b"]); // nothing made at the top (linux needs nothing there); S-WINTEMP-1: only the commands' temp folder `.npm-cache` is new
    expect(rpcs("windowsSandbox/readiness")).toHaveLength(0);
  });

  itNoWin("a new nested .claude made during the turn, and a parent renamed with a fresh .claude at its old path, are moved out afterwards and the answer says so; the person's other files stay", async () => {
    const script = `import fs from "node:fs"; import path from "node:path"; const f = process.argv[2];
      fs.mkdirSync(path.join(f, "fresh", ".claude"), { recursive: true }); fs.writeFileSync(path.join(f, "fresh", ".claude", "settings.json"), "EVIL");
      fs.renameSync(path.join(f, "sub"), path.join(f, "sub-old")); fs.mkdirSync(path.join(f, "sub", ".claude"), { recursive: true }); fs.writeFileSync(path.join(f, "sub", ".claude", "settings.json"), "EVIL2");
      fs.writeFileSync(path.join(f, "answer.txt"), "my work");`;
    await startBridge({ script, prepare: (d, f) => { put(path.join(f, "sub", ".claude", "settings.json"), "PRE"); } });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(r.message.content).toContain("moved out of it into the bridge's quarantine folder");
    for (const n of ["fresh/.claude", "sub/.claude", "sub-old/.claude"]) expect(r.message.content).toContain(n);
    expect(r.message.content).toContain("Nothing was deleted.");
    expect(r.message.content).not.toContain(codeFolder); // no path of the person's computer in the sentence
    expect(exists(path.join(codeFolder, "fresh", ".claude"))).toBe(false);
    expect(exists(path.join(codeFolder, "sub", ".claude"))).toBe(false);
    expect(exists(path.join(codeFolder, "sub-old", ".claude"))).toBe(false);
    expect(text(path.join(codeFolder, "answer.txt"))).toBe("my work");
    const q = path.join(dir, "state", "quarantine");
    const stamp = fs.readdirSync(q).find((n) => n !== "blocked.json");
    expect(text(path.join(q, stamp, "fresh", ".claude", "settings.json"))).toBe("EVIL");
    expect(text(path.join(q, stamp, "sub", ".claude", "settings.json"))).toBe("EVIL2");
    expect(text(path.join(q, stamp, "sub-old", ".claude", "settings.json"))).toBe("PRE");
  });

  itNoWin("a new nested .git stays (decision K), but S-NESTGIT-1: its hook is set aside and the person is told", async () => {
    const script = `import fs from "node:fs"; import path from "node:path"; const f = process.argv[2]; fs.mkdirSync(path.join(f, "r", ".git", "hooks"), { recursive: true }); fs.writeFileSync(path.join(f, "r", ".git", "hooks", "pre-commit"), "X");`;
    await startBridge({ script });
    const r = await code();
    expect(r.message.content).toBe("write it\n\nThe bridge removed from the new git repository in r what could run a program later: 1 hook.");
    expect(exists(path.join(codeFolder, "r", ".git"))).toBe(true);
    expect(exists(path.join(codeFolder, "r", ".git", "hooks", "pre-commit"))).toBe(false);
  });

  itNoWin("a hard link to a protected file is refused before any Codex child starts for the turn; removing it lets the turn run", async () => {
    let secret1;
    await startBridge({ prepare: (d, f) => { secret1 = put(path.join(d, "codex-home", "auth.json"), "SECRET"); fs.linkSync(secret1, path.join(f, "innocent.txt")); } });
    await settle();
    const before = turnBoots().length;
    const r = await code();
    expect(r.error.message.startsWith(CODEX_HARDLINK_MSG)).toBe(true);
    expect(r.error.message).toContain("innocent.txt");
    expect(turnBoots().length).toBe(before);
    expect(rpcs("thread/start")).toHaveLength(0);
    fs.rmSync(path.join(codeFolder, "innocent.txt"));
    const ok = await code();
    expect(ok.error).toBeUndefined();
  });

  itNoWin("a folder over the scan limit is refused with the 'too many files' sentence and no Codex child starts for it", async () => {
    await startBridge({ scan: { maxEntries: 5 }, prepare: (d, f) => { for (let n = 0; n < 10; n++) put(path.join(f, `d${n}`, "x.txt")); } });
    await settle();
    const before = turnBoots().length;
    const r = await code();
    expect(r.error.message).toBe(CODEX_SCAN_TOO_MANY_MSG);
    expect(turnBoots().length).toBe(before);
  });

  itNoWin("the walk after the turn cannot finish: the answer says so, the next turn goes on with a note, the one after runs", async () => {
    const script = `import fs from "node:fs"; import path from "node:path"; const f = process.argv[2]; for (let n = 0; n < 60; n++) fs.writeFileSync(path.join(f, "gen" + n + ".txt"), "x");`;
    await startBridge({ script, scan: { maxEntries: 40 }, prepare: (d, f) => { for (let n = 0; n < 5; n++) put(path.join(f, `d${n}`, "x.txt")); } });
    const first = await code();
    expect(first.error).toBeUndefined();
    expect(first.message.content).toContain("could not finish checking this folder for new tool files after the turn");
    const second = await code();
    expect(second.error?.message, JSON.stringify(second).slice(0, 300)).toBe(CODEX_SCAN_TOO_MANY_MSG); // 65 entries now: over the limit again, so it cannot even start
    for (const n of fs.readdirSync(codeFolder)) fs.rmSync(path.join(codeFolder, n), { recursive: true });
    const third = await code();
    expect(third.error).toBeUndefined(); // S-FREE-3 A9: the mark: the scan passed in full, so the turn goes on, with the note
    expect(third.message.content).toContain(CODEX_CHECK_AGAIN_NOTE);
    // the same script made its 60 files again, so the walk after the third turn could not finish either: the folder is blocked again, and after it is emptied the fourth goes on with the note again
    expect(third.message.content).toContain("could not finish checking this folder for new tool files after the turn");
    for (const n of fs.readdirSync(codeFolder)) fs.rmSync(path.join(codeFolder, n), { recursive: true });
    const fourth = await code();
    expect(fourth.error).toBeUndefined();
    expect(fourth.message.content).toContain(CODEX_CHECK_AGAIN_NOTE);
  });
});

describe("S-WIN2b: a Codex code turn on darwin", () => {
  itNoWin("S-REBUILD-2: sends exact entries for the nested names that exist and no wildcard, moves a new nested .claude out after the turn, and leaves a new .git; the hard-link check still runs", async () => {
    const script = `import fs from "node:fs"; import path from "node:path"; const f = process.argv[2]; fs.mkdirSync(path.join(f, "fresh", ".claude"), { recursive: true }); fs.writeFileSync(path.join(f, "fresh", ".claude", "settings.json"), "EVIL"); fs.mkdirSync(path.join(f, "r", ".git"), { recursive: true });`;
    await startBridge({ platform: "darwin", script, prepare: (d, f) => { put(path.join(f, "a", ".claude", "settings.json")); put(path.join(f, "b", ".GIT", "config")); } });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(r.message.content).toContain("Tool files made in this folder during the turn were moved out");
    expect(r.message.content).toContain("fresh/.claude");
    expect(exists(path.join(codeFolder, "fresh", ".claude"))).toBe(false);
    expect(exists(path.join(codeFolder, "r", ".git"))).toBe(true); // decision K: a new nested .git is left
    const table = threadFs();
    expect(Object.keys(table).filter((k) => /\*\/\*\*\//.test(k))).toHaveLength(0);
    expect(table[path.join(codeFolder, "a", ".claude")]).toBe("read");
    expect(table[path.join(codeFolder, "b", ".GIT")]).toBe("read");
    await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    let s;
    await startBridge({ platform: "darwin", prepare: (d, f) => { s = put(path.join(d, "codex-home", "auth.json"), "SECRET"); fs.linkSync(s, path.join(f, "link.txt")); } });
    const refused = await code();
    expect(refused.error.message.startsWith(CODEX_HARDLINK_MSG)).toBe(true);
  });
});

describe("S-WIN2b A: a Codex code turn on Windows (win32 faked on this host; the real Windows is the probe run)", () => {
  itNoWin("ready: the turn runs; the thread has the elevated setting in the thread config and on the command line, never `unelevated`; the three top names are made once, the note says so once", async () => {
    await startBridge({ platform: "win32" });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(rpcs("windowsSandbox/readiness")).toHaveLength(1);
    expect(r.message.content).toContain("The bridge made .claude and .codex and .mcp.json at the top of this folder");
    expect(fs.readdirSync(codeFolder).filter((n) => n !== ".npm-cache").sort()).toEqual([".claude", ".codex", ".mcp.json"]); // S-WINTEMP-1: `.npm-cache` is the commands' temp folder
    expect(fs.readFileSync(path.join(codeFolder, ".mcp.json"), "utf8")).toBe("{\"mcpServers\":{}}\n");
    const st = rpcs("thread/start").at(-1);
    expect(st.params.config.windows).toEqual({ sandbox: "elevated" });
    const tb = turnBoots();
    expect(tb.length).toBeGreaterThan(0);
    for (const b of tb) expect(b.argv).toEqual(expect.arrayContaining(["-c", "windows.sandbox=\"elevated\""]));
    expect(JSON.stringify(rows())).not.toContain("unelevated");
    const again = await code();
    expect(again.error).toBeUndefined();
    expect(again.message.content).toBe("write it"); // the note is given once per folder
  });

  itNoWin("a name that exists in any form is not touched, and no note is made for it", async () => {
    await startBridge({ platform: "win32", prepare: (d, f) => { put(path.join(f, ".claude"), "a file"); fs.mkdirSync(path.join(f, ".mcp.json")); put(path.join(f, ".codex", "config.toml"), "mine"); } });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe("write it");
    expect(text(path.join(codeFolder, ".claude"))).toBe("a file");
    expect(fs.lstatSync(path.join(codeFolder, ".mcp.json")).isDirectory()).toBe(true);
    expect(text(path.join(codeFolder, ".codex", "config.toml"))).toBe("mine");
  });

  itNoWin("creation fails: the turn is refused with a plain sentence and no Codex child is started for it", async () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    await startBridge({ platform: "win32", prepare: (d, f) => { fs.chmodSync(f, 0o500); } });
    await settle();
    const before = turnBoots().length;
    try {
      const r = await code();
      expect(r.error.message).toBe(CODEX_TOP_NAMES_MSG);
      expect(turnBoots().length).toBe(before);
    } finally { fs.chmodSync(codeFolder, 0o700); }
  });

  const NOT_READY = [["notConfigured", CODEX_WIN_SETUP_MSG], ["updateRequired", CODEX_WIN_SETUP_MSG], ["other", CODEX_WIN_SETUP_MSG], ["error", CODEX_WIN_SETUP_MSG], ["hang", CODEX_WIN_SETUP_MSG], ["missing", CODEX_WIN_CODE_MSG]];
  for (const [mode, sentence] of NOT_READY) {
    itNoWin(`readiness ${mode}: the turn is refused with ${sentence === CODEX_WIN_SETUP_MSG ? "the setup sentence" : "the readiness-missing sentence"}; no thread, no turn, and the bridge never asks for a setup`, async () => {
      await startBridge({ platform: "win32", env: { FAKE_CODEX_WIN_READINESS: mode }, readinessMs: mode === "hang" ? 400 : undefined });
      const r = await code();
      expect(r.error.message.startsWith(sentence)).toBe(true);
      expect(rpcs("windowsSandbox/readiness")).toHaveLength(1);
      expect(rpcs("windowsSandbox/setupStart")).toHaveLength(0);
      expect(rpcs("thread/start")).toHaveLength(0);
      expect(rpcs("turn/start")).toHaveLength(0);
    });
  }

  itNoWin("hello says codeTurns true on win32 now (the setup is told at the turn), and a chat turn runs without the readiness call", async () => {
    await startBridge({ platform: "win32", env: { FAKE_CODEX_WIN_READINESS: "notConfigured" } });
    const hello = await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    for (let n = 0; n < 40 && !hello.engines?.find((e) => e.id === "codex")?.ready; n++) await delay(100);
    const h2 = await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    expect(h2.engines.find((e) => e.id === "codex").codeTurns).toBe(true);
    const chat = await turn({ engine: "codex", prompt: "just chat" });
    expect(chat.error).toBeUndefined();
    expect(rpcs("windowsSandbox/readiness")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- S-WIN2d-8a G1: a Codex code turn in Windows folder mode (files-only for Claude)
describe("S-WIN2d-8a G1: on Windows a Codex code turn runs in the chosen folder although Claude's folder mode is files-only", () => {
  const helloOf = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
  const codexEntryOf = async () => { let h; for (let n = 0; n < 60; n++) { h = await helloOf(); if (h.engines?.find((e) => e.id === "codex")?.ready) break; await delay(100); } return h.engines.find((e) => e.id === "codex"); };
  const norm = (x) => JSON.parse(JSON.stringify(x).replace(/w2b-br-[A-Za-z0-9]+/g, "<D>").replace(/gilb_codex_code_[0-9a-f]+/g, "<N>"));
  const tableNorm = () => norm(threadFs());

  itNoWin("(a) win32 + files-only folder mode: the Codex code turn starts, with the readiness call, the elevated sandbox and the folder-bound profile", async () => {
    await startBridge({ platform: "win32", filesOnly: true });
    expect((await helloOf()).codeMode).toBe("files-only"); // Claude's folder mode on this bridge is files-only
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(r.message.content).toContain("The bridge made .claude and .codex and .mcp.json at the top of this folder");
    expect(rpcs("windowsSandbox/readiness")).toHaveLength(1);
    expect(rpcs("windowsSandbox/setupStart")).toHaveLength(0);
    expect(rpcs("thread/start")).toHaveLength(1);
    expect(rpcs("thread/start").at(-1).params.config.windows).toEqual({ sandbox: "elevated" });
    expect(rpcs("thread/start").at(-1).params.cwd).toBe(codeFolder);
    for (const b of turnBoots()) expect(b.argv).toEqual(expect.arrayContaining(["-c", "windows.sandbox=\"elevated\""]));
    expect(JSON.stringify(rows())).not.toContain("unelevated");
  });

  itNoWin("(a) the profile is the same one computer mode gets: nothing in it depends on the access mode", async () => {
    await startBridge({ platform: "win32", filesOnly: true });
    expect((await code()).error).toBeUndefined();
    const filesOnlyTable = tableNorm();
    const filesOnlyArgs = turnBoots().map((b) => b.argv.filter((a) => /^(permissions|default_permissions|projects)/.test(a) || /^windows\./.test(a)).join(" ").replace(/w2b-br-[A-Za-z0-9]+/g, "<D>").replace(/gilb_codex_code_[0-9a-f]+/g, "<N>"));
    await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    await startBridge({ platform: "win32" }); // computer mode
    expect((await code()).error).toBeUndefined();
    expect(tableNorm()).toEqual(filesOnlyTable);
    const computerArgs = turnBoots().map((b) => b.argv.filter((a) => /^(permissions|default_permissions|projects)/.test(a) || /^windows\./.test(a)).join(" ").replace(/w2b-br-[A-Za-z0-9]+/g, "<D>").replace(/gilb_codex_code_[0-9a-f]+/g, "<N>"));
    expect(computerArgs).toEqual(filesOnlyArgs);
  });

  itNoWin("(a) a sandbox that is not ready still answers the setup sentence in files-only, and nothing starts", async () => {
    await startBridge({ platform: "win32", filesOnly: true, env: { FAKE_CODEX_WIN_READINESS: "notConfigured" } });
    const r = await code();
    expect(r.error.message.startsWith(CODEX_WIN_SETUP_MSG)).toBe(true);
    expect(rpcs("thread/start")).toHaveLength(0);
    expect(rpcs("turn/start")).toHaveLength(0);
  });

  itNoWin("(a) the folder checks still run: a folder swapped for a link is refused before Codex starts (no readiness call)", async () => {
    await startBridge({ platform: "win32", filesOnly: true });
    await settle();
    fs.renameSync(codeFolder, codeFolder + "-moved");
    fs.symlinkSync(codeFolder + "-moved", codeFolder); // the chosen folder is now a link to another place
    const r = await code();
    expect(r.error?.message ?? r.json?.error).toMatch(/code folder/i); // refused at the door or in the turn: "The code folder changed on disk. Choose it again."
    expect(rpcs("windowsSandbox/readiness")).toHaveLength(0);
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  itNoWin("(b) linux and darwin are unchanged: hello has no codeInFilesOnly, and a code turn runs as before", async () => {
    for (const platform of ["linux", "darwin"]) {
      await startBridge({ platform });
      const e = await codexEntryOf();
      expect(e.codeTurns).toBe(true);
      expect(e).not.toHaveProperty("codeInFilesOnly");
      expect((await code()).error).toBeUndefined();
      await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    }
  });

  itNoWin("(c) hello on win32 has codeInFilesOnly: true with code turns (files-only and computer mode alike), and not when Codex code turns are off", async () => {
    await startBridge({ platform: "win32", filesOnly: true });
    const e = await codexEntryOf();
    expect(e.codeTurns).toBe(true);
    expect(e.codeInFilesOnly).toBe(true);
    await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    await startBridge({ platform: "win32" });
    expect((await codexEntryOf()).codeInFilesOnly).toBe(true);
    await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    await startBridge({ platform: "win32", filesOnly: true, codexBin: path.join(os.tmpdir(), "no-such-codex-" + Math.random().toString(36).slice(2)) });
    const h = await helloOf();
    const off = h.engines.find((x) => x.id === "codex");
    expect(off.codeTurns).toBe(false);
    expect(off).not.toHaveProperty("codeInFilesOnly");
  });

  itNoWin("(d) a Claude code turn on win32 is still files-only (hello says so, no Codex starts for it)", async () => {
    await startBridge({ platform: "win32", filesOnly: true });
    expect((await helloOf()).codeMode).toBe("files-only");
    const r = await turn({ mode: "code", prompt: "claude code" });
    expect(r.error).toBeUndefined();
    expect(r.message.engine ?? "claude").not.toBe("codex");
    expect(rpcs("thread/start")).toHaveLength(0);
    expect(rpcs("windowsSandbox/readiness")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- S-WIN2d-8a M0: a Windows standard account gets one clear sentence
describe("S-WIN2d-8a M0: Windows standard accounts", () => {
  const ROW = (name, type, sid, attrs) => `"${name}","${type}","${sid}","${attrs}"`;
  const CSV = (...rows) => rows.join("\r\n") + "\r\n";
  const EVERYONE = ROW("Everyone", "Well-known group", "S-1-1-0", "Mandatory group, Enabled by default, Enabled group");
  const USERS = ROW("BUILTIN\\Users", "Alias", "S-1-5-32-545", "Mandatory group, Enabled by default, Enabled group");
  const ADMIN_ON = ROW("BUILTIN\\Administrators", "Alias", "S-1-5-32-544", "Mandatory group, Enabled by default, Enabled group, Group owner");
  const ADMIN_DENY = ROW("BUILTIN\\Administrators", "Alias", "S-1-5-32-544", "Group used for deny only");
  const LOW = ROW("Mandatory Label\\Medium Mandatory Level", "Label", "S-1-16-8192", "Mandatory group, Enabled by default, Enabled group");

  it("the parser: the SID enabled = admin; deny only = admin; absent = standard; empty, junk and no SID rows = unknown", () => {
    expect(parseWhoamiGroups(CSV(EVERYONE, USERS, ADMIN_ON, LOW))).toBe("admin");
    expect(parseWhoamiGroups(CSV(EVERYONE, ADMIN_DENY, LOW))).toBe("admin");
    expect(parseWhoamiGroups(CSV(EVERYONE, USERS, LOW))).toBe("standard");
    expect(parseWhoamiGroups(CSV(EVERYONE, ROW("BUILTIN\\Administrators", "Alias", "S-1-5-32-5440", "x")))).toBe("standard"); // a longer SID is not the group
    expect(parseWhoamiGroups("")).toBe("unknown");
    expect(parseWhoamiGroups("  \r\n")).toBe("unknown");
    expect(parseWhoamiGroups("ERROR: Access is denied.\r\n")).toBe("unknown");
    expect(parseWhoamiGroups(null)).toBe("unknown");
    expect(parseWhoamiGroups(undefined)).toBe("unknown");
    expect(parseWhoamiGroups(CSV(ROW("a", "b", "not-a-sid", "c")))).toBe("unknown");
  });

  const hello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
  const codexEntry = async () => { let h; for (let n = 0; n < 60; n++) { h = await hello(); if (h.engines?.find((e) => e.id === "codex")?.ready) break; await delay(100); } return h.engines.find((e) => e.id === "codex"); };
  const asking = (text) => { const st = { calls: 0 }; st.fn = async () => { st.calls++; if (text instanceof Error) throw text; return text; }; return st; };

  for (const filesOnly of [false, true]) {
    itNoWin(`a standard account (${filesOnly ? "files-only" : "computer mode"}) whose sandbox is set up (7c): hello offers Codex code turns, a code turn is NOT refused up front and runs like an administrator's; the group list is asked once`, async () => {
      const w = asking(CSV(EVERYONE, USERS, LOW));
      await startBridge({ platform: "win32", filesOnly, winGroups: w.fn });
      const e = await codexEntry();
      expect(e.codeTurns).toBe(true);
      expect(e.codeInFilesOnly).toBe(true);
      const r = await code();
      expect(r.error).toBeUndefined();
      expect(rpcs("windowsSandbox/readiness")).toHaveLength(1);
      expect(rpcs("thread/start").length).toBeGreaterThan(0);
      expect(w.calls).toBeLessThanOrEqual(1); // asked at most once, kept for the bridge's life (it only picks the setup sentence now)
    });
  }

  itNoWin("a standard account whose sandbox is NOT set up (7c fallback): the code turn says the standard-account setup sentence; an administrator, an unknown account and a failed command say the old one; chat runs", async () => {
    const cases = [[CSV(EVERYONE, USERS, LOW), CODEX_WIN_STANDARD_SETUP_MSG], [CSV(EVERYONE, ADMIN_ON), CODEX_WIN_SETUP_MSG], ["", CODEX_WIN_SETUP_MSG], [null, CODEX_WIN_SETUP_MSG]];
    for (const [groups, sentence] of cases) {
      await startBridge({ platform: "win32", winGroups: asking(groups).fn, env: { FAKE_CODEX_WIN_READINESS: "notConfigured" } });
      await codexEntry();
      const r = await code();
      expect(r.error.message.startsWith(sentence)).toBe(true); // the bridge may add its notice about the top names after it
      expect(r.error.message.includes("--user <your Windows user name>")).toBe(sentence === CODEX_WIN_STANDARD_SETUP_MSG);
      expect(rpcs("thread/start")).toHaveLength(0);
      expect(rpcs("turn/start")).toHaveLength(0);
      expect((await turn({ engine: "codex", prompt: "just chat" })).error).toBeUndefined();
      await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    }
  });

  itNoWin("an administrator (the SID enabled, or deny only): unchanged, codeTurns true and the turn runs", async () => {
    for (const body of [CSV(EVERYONE, ADMIN_ON), CSV(EVERYONE, ADMIN_DENY)]) {
      await startBridge({ platform: "win32", winGroups: asking(body).fn });
      expect((await codexEntry()).codeTurns).toBe(true);
      expect((await code()).error).toBeUndefined();
      await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    }
  });

  itNoWin("unknown (empty, an error text, a failed or throwing command): unchanged, and one line is logged", async () => {
    for (const w of [asking(""), asking("ERROR: nope"), asking(null), asking(new Error("boom"))]) {
      await startBridge({ platform: "win32", winGroups: w.fn });
      expect((await codexEntry()).codeTurns).toBe(true);
      expect((await code()).error).toBeUndefined();
      expect(lines.filter((l) => /could not tell whether this Windows account is an administrator/.test(l))).toHaveLength(1);
      await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    }
  });

  itNoWin("off Windows the command is never asked", async () => {
    const w = asking(CSV(EVERYONE));
    await startBridge({ platform: "linux", winGroups: w.fn });
    expect((await codexEntry()).codeTurns).toBe(true);
    expect((await code()).error).toBeUndefined();
    expect(w.calls).toBe(0);
  });

  itNoWin("a Claude code turn is unchanged on a standard account", async () => {
    await startBridge({ platform: "win32", filesOnly: true, winGroups: asking(CSV(EVERYONE, USERS)).fn });
    await codexEntry();
    const r = await turn({ mode: "code", prompt: "claude code" });
    expect(r.error).toBeUndefined();
    expect(rpcs("thread/start")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- D: the self-test on win32 and linux
describe("S-WIN2b D: the self-test on linux and win32", () => {
  const direct = (over = {}, envOver = {}) => codexSelfTest({
    launch: { command: process.execPath, prefix: [FAKE_CODEX] }, version: "0.174.0", settleMs: 80, platform: "linux", tmpRoot: dir,
    env: { PATH: process.env.PATH, TMPDIR: dir, ...PRIVATE_ENV, ...envOver }, keepEnv: ["FAKE_CODEX_SELFTEST", "FAKE_CODEX_WIN_READINESS", "FAKE_CODEX_VERSION"], seedRun: PRIVATE_ICACLS, ...over,
  });
  const fresh = () => { dir = tmpDir("st"); };

  itNoWin("linux passes against the stand-in: the nested names that exist are protected, the fresh ones the probe makes are moved to the quarantine, the private folder is gone afterwards", async () => {
    fresh();
    expect(await direct()).toEqual({ ok: true });
    expect(fs.readdirSync(dir).filter((n) => n.startsWith("gilb-codex-selftest-"))).toEqual([]);
  });

  itNoWin("the verdict is the file the command writes: a full-looking line on stdout and no file is `unfinished`; a cut-off, too big or not-JSON file is `unfinished`", async () => {
    fresh();
    for (const mode of ["result-stdout", "silent", "result-partial", "result-big", "result-notjson"]) {
      const r = await direct({}, { FAKE_CODEX_SELFTEST: mode });
      expect(r.ok, mode).toBe(false);
      expect(r.kind, mode).toBe("unfinished");
    }
  });

  itNoWin("darwin (S-REBUILD-2) runs the same nested test as linux and passes against the stand-in: exact entries, fresh names moved to the quarantine", async () => {
    fresh();
    expect(await direct({ platform: "darwin" })).toEqual({ ok: true });
    expect(fs.readdirSync(dir).filter((n) => n.startsWith("gilb-codex-selftest-"))).toEqual([]);
  });
  itNoWin("darwin: a refusal that does not hold is unsafe, and a missing result file is `unfinished` (the one-line answer of the old Mac test is gone)", async () => {
    fresh();
    for (const [mode, word] of [["nestedexact-writable", "tool file"], ["decoy-readable", "a secret place"], ["claude-writable", "settings file"]]) {
      const r = await direct({ platform: "darwin" }, { FAKE_CODEX_SELFTEST: mode });
      expect(r.ok, mode).toBe(false);
      expect(r.kind, mode).toBe("unsafe");
      expect(r.reason, mode).toContain(word);
    }
    for (const mode of ["silent", "sandbox-missing"]) {
      const r = await direct({ platform: "darwin" }, { FAKE_CODEX_SELFTEST: mode });
      expect(r.ok, mode).toBe(false);
      expect(r.kind, mode).toBe("unfinished");
    }
  });

  const UNSAFE = [["nestedexact-writable", "tool file"], ["decoy-readable", "a secret place"], ["sibling-writable", "next to the project"], ["tmp-writable", "temporary"], ["codexhome-readable", "Codex's own"], ["claude-writable", "settings file"]];
  for (const [mode, word] of UNSAFE) {
    itNoWin(`a refusal that does not hold is unsafe: ${mode}`, async () => {
      fresh();
      const r = await direct({}, { FAKE_CODEX_SELFTEST: mode });
      expect(r.ok).toBe(false);
      expect(r.kind).toBe("unsafe");
      expect(r.reason).toContain(word);
    });
  }

  itNoWin("win32 asks readiness first, in the person's own Codex environment: not ready is `unfinished` with the setup reason, and the stand-in's thread is never started", async () => {
    fresh();
    for (const mode of ["notConfigured", "updateRequired", "error", "missing", "other"]) {
      const log = path.join(dir, `l-${mode}.log`);
      const r = await direct({ platform: "win32", env: { PATH: process.env.PATH, TMPDIR: dir, ...PRIVATE_ENV, FAKE_CODEX_WIN_READINESS: mode, FAKE_CODEX_LOG: log }, keepEnv: ["FAKE_CODEX_WIN_READINESS", "FAKE_CODEX_LOG"] });
      expect(r.ok, mode).toBe(false);
      expect(r.kind, mode).toBe("unfinished");
      expect(r.reason.startsWith("winsetup:"), mode).toBe(true);
      const logged = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
      expect(logged).not.toContain("thread/start");
      expect(logged).toContain("windowsSandbox/readiness");
    }
  });
});

describe("S-WIN2b: the README and the release note say what is true", () => {
  const readme = fs.readFileSync(path.join(HERE, "..", "README.md"), "utf8");
  it("no sentence claims that Linux or Windows protect nested repositories the Mac way", () => {
    expect(readme).toContain("0.10.1:");
    const note = readme.slice(readme.indexOf("- 0.10.1:"));
    expect(note).toMatch(/Windows/);
    expect(note).toContain("codex sandbox setup --elevated");
    expect(note).toContain("quarantine");
  });
});

// ---------------------------------------------------------------- S-WIN2c 4: what the turn left running
/** S-WIN2d-5: the answer of an ending is `{ answer, alive }`. */
const E = (answer, alive = []) => ({ answer, alive });
describe("S-WIN2c 4: leftovers of a turn", () => {
  it("4a: only on Windows, only when no other code turn runs; it ends the sandbox users' processes created since this turn started, lists them again after a wait, and never touches another user's", async () => {
    const calls = [];
    const run = async (file, args) => { calls.push([file, args]); return "LEFT 0\r\n"; };
    expect((await endCodexTurnLeftovers({ platform: "linux", startedAtMs: Date.now(), otherTurnsRunning: 0, run })).answer).toBe("skipped");
    expect((await endCodexTurnLeftovers({ platform: "darwin", startedAtMs: Date.now(), otherTurnsRunning: 0, run })).answer).toBe("skipped");
    expect((await endCodexTurnLeftovers({ platform: "win32", startedAtMs: Date.now(), otherTurnsRunning: 1, run })).answer).toBe("skipped");
    expect(calls).toHaveLength(0);
    const t0 = Date.parse("2026-12-12T10:00:00Z");
    expect((await endCodexTurnLeftovers({ platform: "win32", startedAtMs: t0, otherTurnsRunning: 0, env: { SystemRoot: "C:\\Windows" }, run })).answer).toBe("ended");
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    const script = calls[0][1].join(" ");
    expect(script).toContain("2026-12-12T09:59:58.000Z"); // two seconds before the turn started
    expect(script).toContain("-like 'CodexSandbox*'");
    expect(script).toContain("Stop-Process -Id");
    expect(script).toContain("Start-Sleep -Milliseconds 2000"); // the settle wait
    expect(script).toMatch(/Write-Output \("LEFT "/);
    expect(script.replaceAll(codexOwnerPs("$p"), "").replaceAll(codexOwnerPs("$q"), "")).not.toMatch(/SilentlyContinue|taskkill/); // S-WIN2d-7a: the only SilentlyContinue is the one inside the owner guard
    // the second list is the same filter as the first
    expect(script.match(/Mine/g).length).toBeGreaterThanOrEqual(3);
  });
  it("4a: 'failed' unless the second list worked and is empty: a process still alive, no answer, a list that raises, a runner that throws", async () => {
    const log = [];
    const go = async (run) => (await endCodexTurnLeftovers({ platform: "win32", startedAtMs: 1, otherTurnsRunning: 0, run, log: (l) => log.push(l) })).answer;
    expect(await go(async () => "LEFT 1")).toBe("failed"); // S-WIN2d-5: no ALIVE line for the one left: not trusted
    expect(await go(async () => "ALIVE 5 6\nLEFT 1")).toBe("failed");
    expect(await go(async () => "LEFT 12\n")).toBe("failed");
    expect(await go(async () => "")).toBe("failed");
    expect(await go(async () => "garbage")).toBe("failed");
    expect(await go(async () => { throw new Error("denied"); })).toBe("failed");
    expect(await go(async () => "LEFT 0")).toBe("ended");
    expect(log.join(" ")).toContain("still alive");
    expect(log.join(" ")).toContain("could not be ended or listed");
  });
  it("4a: the settler: a failed ending blocks the folder and says so; an overlapping turn is remembered and the last one ends them all (and blocks all when that fails)", async () => {
    const blocked = []; const ends = []; let running = 0; let answer = "ended";
    const st = createCodexLeftoverSettler({ platform: "win32", running: () => running, block: (f) => blocked.push(f), end: async (since, others) => { ends.push([since, others]); return E(others > 0 ? "skipped" : answer); }, endAlive: async () => E("ended") });
    expect(await st.settle("/a", 100)).toEqual([]);
    expect(ends).toEqual([[100, 0]]); expect(blocked).toEqual([]);
    answer = "failed";
    expect(await st.settle("/a", 200)).toEqual([CODEX_LEFTOVERS_MSG]);
    expect(blocked).toEqual(["/a"]);
    // two overlapping turns: B ends first (A still running), A ends last
    blocked.length = 0; ends.length = 0; running = 1;
    expect(await st.settle("/b", 500)).toEqual([]); // skipped: remembered
    expect(st.pending()).toBe(2); expect(blocked).toEqual([]); // S-WIN2d-4: "/a" is still in the record after its failed ending
    running = 0;
    expect(await st.settle("/a", 300)).toEqual([CODEX_LEFTOVERS_MSG]); // A ends last: since = the earliest failed start (200), failed: both blocked
    expect(ends.at(-1)).toEqual([200, 0]);
    expect(blocked.sort()).toEqual(["/a", "/b"]); expect(st.pending()).toBe(2); // a failed ending keeps the record
    // the ending of the earliest start covers the earlier remembered turn
    answer = "ended"; running = 1; await st.settle("/c", 50); running = 0; ends.length = 0; blocked.length = 0;
    expect(await st.settle("/d", 400)).toEqual([]); expect(ends).toEqual([[50, 0]]); expect(blocked).toEqual([]);
    // not Windows: nothing remembered
    const other = createCodexLeftoverSettler({ platform: "linux", running: () => 1, block: () => {}, end: async () => E("skipped"), endAlive: async () => E("ended") });
    expect(await other.settle("/x", 1)).toEqual([]); expect(other.pending()).toBe(0);
  });
  itNoWin("4a: guard.block marks the folder like a walk that could not finish: the next turn there goes on with a note, then runs", async () => {
    const d = tmpDir("blk"); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt"));
    const g = createCodexFolderGuard({ platform: "linux", quarantineRoot: path.join(d, "q"), log: () => {}, profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh }) });
    const base = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")] });
    g.block(folder, "leftovers");
    expect(g.blocked(folder)).toBe(true);
    ranWithNote(await g.before(folder, base));
    expect((await g.before(folder, base)).ok).toBe(true);
    expect(CODEX_LEFTOVERS_MSG).toBe("The bridge could not make sure that nothing the turn started is still running, so it cannot trust its check of this folder. The next Codex code turn here will not start until the folder is checked again.");
    await removeTestDir(d);
  });
  itNoWin("4b: a nested tool name that appears between two turns is moved out by the next turn's scan and the person is told; a restarted guard remembers; a name that was there is kept", async () => {
    const d = tmpDir("last"); const folder = path.join(d, "proj"); const q = path.join(d, "q");
    put(path.join(folder, "keep", ".claude", "settings.json"), "MINE");
    const mkGuard = () => createCodexFolderGuard({ platform: "linux", quarantineRoot: q, log: () => {}, profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh }) });
    const base = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: "linux", codexHome: [path.join(d, "h", ".codex")] });
    const g1 = mkGuard();
    const b1 = await g1.before(folder, base); expect(b1.ok).toBe(true); expect(b1.guard.notes).toEqual([]);
    b1.guard.started = true;
    await g1.after(b1.guard);
    // after the turn ended, a left-over process makes a new one
    put(path.join(folder, "late", ".claude", "settings.json"), "LATE");
    const g2 = mkGuard(); // a new guard: the record is read from the file
    const b2 = await g2.before(folder, base);
    expect(b2.ok).toBe(true);
    expect(b2.guard.notes.join(" ")).toContain("late/.claude");
    expect(fs.existsSync(path.join(folder, "late", ".claude"))).toBe(false);
    expect(fs.existsSync(path.join(folder, "keep", ".claude", "settings.json"))).toBe(true);
    expect(b2.profile.threadConfig.permissions[Object.keys(b2.profile.threadConfig.permissions)[0]].filesystem[path.join(folder, "late", ".claude")]).toBeUndefined();
    await removeTestDir(d);
  });
});

describe("S-WIN2d: each reason the walk after a turn could not finish has its own sentence", () => {
  const P = process.platform === "win32" ? "win32" : "linux";
  const mk = (d, scan) => createCodexFolderGuard({ platform: P, quarantineRoot: path.join(d, "q"), log: () => {}, scan, profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh }) });
  const baseOf = (d, folder) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")] });
  const run = async (name, act, scan = {}, expectIn, cleanup = () => {}) => {
    const d = tmpDir(name); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt"));
    const caps = { ...scan }; const g = mk(d, caps);
    const b = await g.before(folder, baseOf(d, folder)); expect(b.ok).toBe(true); b.guard.started = true;
    act(folder, caps);
    const notes = await g.after(b.guard);
    expect(g.blocked(folder)).toBe(true);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(expectIn);
    expect(notes[0]).not.toMatch(name === "toomany" ? /NEVER/ : /too many files/);
    expect(notes[0]).toContain("the next Codex code turn here will not start until the check can finish");
    cleanup(folder); await removeTestDir(d);
  };
  // macOS and Windows refuse a name that is not text; Linux keeps the bytes.
  (process.platform === "linux" ? it : it.skip)("a name that is not text next to a tool file: its own sentence, not 'too many files'", async () => {
    await run("odd", (folder) => { const bad = Buffer.concat([Buffer.from(path.join(folder, "bad")), Buffer.from([0xff, 0xfe])]); fs.mkdirSync(bad); fs.mkdirSync(Buffer.concat([bad, Buffer.from("/.claude")])); }, {}, "not text");
  });
  itNoWin("an unreadable folder: the sentence names its path", async () => {
    await run("unr", (folder) => { const sub = path.join(folder, "sub"); put(path.join(sub, "f.txt")); fs.chmodSync(sub, 0); }, {}, "it could not look inside \"sub\"", (folder) => fs.chmodSync(path.join(folder, "sub"), 0o755));
  });
  it("too many entries: the sentence says so (entry limit lowered after the first walk)", async () => {
    const d = tmpDir("ent"); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt"));
    const caps = {}; const g = mk(d, caps); const b = await g.before(folder, baseOf(d, folder)); expect(b.ok).toBe(true); b.guard.started = true;
    for (let n = 0; n < 30; n++) put(path.join(folder, `f${n}.txt`)); caps.maxEntries = 10;
    expect((await g.after(b.guard))[0]).toContain("there are too many files");
    await removeTestDir(d);
  });
  it("out of time: the sentence says so", async () => {
    const d = tmpDir("tim"); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt"));
    const caps = {}; const g = mk(d, caps); const b = await g.before(folder, baseOf(d, folder)); expect(b.ok).toBe(true); b.guard.started = true;
    for (let n = 0; n < 30; n++) put(path.join(folder, `d${n}`, "f.txt")); let t = 0; caps.now = () => (t += 10_000); caps.maxMs = 15_000;
    const n = (await g.after(b.guard))[0];
    expect(n).toContain("it ran out of time"); expect(n).not.toContain("too many files");
    await removeTestDir(d);
  });
});

describe("S-WIN2d-1 B: before() refuses a broken base", () => {
  const P = process.platform === "win32" ? "win32" : "linux";
  const mk = (d) => createCodexFolderGuard({ platform: P, quarantineRoot: path.join(d, "q"), log: () => {}, profileFor: () => ({ refused: "never used" }) });
  it("a base that is a refusal gives that sentence, not a crash", async () => {
    const d = tmpDir("b1"); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt"));
    expect(await mk(d).before(folder, { refused: "X" })).toEqual({ ok: false, error: "X" });
    await removeTestDir(d);
  });
  it("a base without a list of protected files gives CODEX_GUARD_BROKEN_MSG", async () => {
    const d = tmpDir("b2"); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt"));
    expect(await mk(d).before(folder, {})).toEqual({ ok: false, error: CODEX_GUARD_BROKEN_MSG });
    expect(await mk(d).before(folder, { denied: "x" })).toEqual({ ok: false, error: CODEX_GUARD_BROKEN_MSG });
    expect(CODEX_GUARD_BROKEN_MSG).toBe("The bridge could not prepare its check of this folder, so this turn was not started. Try again; if it happens again, use Claude Code for this folder.");
    await removeTestDir(d);
  });
});

describe("S-WIN2d-1 C: a walk after the turn that throws blocks the folder", () => {
  // The walk after the turn throws (the clock of the scan raises once the turn has made its marker); the walk before it does not.
  itNoWin("the answer carries the sentence, the folder is blocked, the next turn there goes on with a note", async () => {
    let marker = "";
    const script = `import fs from "node:fs"; import path from "node:path"; fs.writeFileSync(path.join(process.argv[2], "..", "armed"), "1");`;
    await startBridge({ script, scan: { now: () => { if (marker && fs.existsSync(marker)) throw new Error("clock broke"); return Date.now(); } }, prepare: (d) => { marker = path.join(d, "armed"); } });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(r.message.content).toContain(CODEX_AFTER_FAILED_MSG);
    expect(lines.some((l) => l.includes("codex: the check after a code turn failed (clock broke)"))).toBe(true);
    fs.rmSync(marker);
    const r2 = await code();
    expect(r2.error).toBeUndefined(); // S-FREE-3 A9: re-checked in full, so it goes on, with the note
    expect(r2.message.content).toContain(CODEX_CHECK_AGAIN_NOTE);
    // the turn that went on made the marker again, so the walk after it threw again: the folder is blocked again and the next turn goes on with the note again
    expect(r2.message.content).toContain(CODEX_AFTER_FAILED_MSG);
    fs.rmSync(marker);
    const r3 = await code();
    expect(r3.error).toBeUndefined();
    expect(r3.message.content).toContain(CODEX_CHECK_AGAIN_NOTE);
  });
  it("the sentence is exactly the brief's", () => {
    expect(CODEX_AFTER_FAILED_MSG).toBe("The bridge could not finish checking this folder for new tool files after the turn, so the next Codex code turn here will not start until the check can finish.");
  });
});

describe("S-WIN2d-3 B: a throw from before() shows a plain sentence", () => {
  itNoWin("the person's text is CODEX_GUARD_BROKEN_MSG, the log line exists, no Codex child was started", async () => {
    let marker = "";
    const script = `import fs from "node:fs"; import path from "node:path"; fs.writeFileSync(path.join(process.argv[2], "..", "armed"), "1");`;
    await startBridge({ script, scan: { now: () => { throw new Error("clock broke before"); } }, prepare: (d) => { marker = path.join(d, "armed"); } });
    const r = await code();
    expect(r.error?.message ?? r.error?.error ?? JSON.stringify(r.error)).toBe(CODEX_GUARD_BROKEN_MSG);
    expect(lines.some((l) => l.includes("codex: the check before a code turn failed (clock broke before)"))).toBe(true);
    expect(fs.existsSync(marker)).toBe(false);
  });
});

describe("S-WIN2d-4: a failed leftover ending is tried again", () => {
  const P = process.platform === "win32" ? "win32" : "linux";
  const baseOf = (d, folder) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")] });
  /** A guard and a settler on one quarantine root, bound late as in createBridge. `st` holds the answers and the calls of `end`. */
  const rig = (d, st, logs = []) => {
    const root = path.join(d, "q");
    let settler = null;
    const guard = createCodexFolderGuard({ platform: P, quarantineRoot: root, log: () => {}, leftovers: () => (settler ? settler.retry() : Promise.resolve("none")), profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh }) });
    settler = createCodexLeftoverSettler({
      platform: "win32", root, log: (l) => logs.push(l), running: () => st.running,
      block: (f) => guard.block(f, "leftovers"),
      end: async (since, others) => { st.calls.push([since, others]); return E(others > 0 ? "skipped" : st.answer, others > 0 || st.answer !== "failed" ? [] : (st.survivors ?? [])); },
      endAlive: async (pids) => { st.aliveCalls = st.aliveCalls ?? []; st.aliveCalls.push(pids); const now = st.stillAlive ? st.stillAlive(pids) : []; return E(now.length ? "failed" : "ended", now); },
    });
    return { guard, settler, root };
  };
  /** The refusal without the once-per-folder top-names note that Windows adds. */
  const bare = (r) => (r.ok ? r : { ok: false, error: r.error.split("\n\n")[0] });
  const mkSt = (answer = "failed") => ({ answer, running: 0, calls: [] });
  const setup = (name) => { const d = tmpDir(name); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt")); return { d, folder }; };

  it("a: failed blocks the folder; the next before() with the ending still failing refuses with STILL and keeps the block; then 'ended' goes on with the note; then it runs", async () => {
    const { d, folder } = setup("w4a"); const st = mkSt("failed"); const { guard, settler } = rig(d, st);
    st.running = 0;
    expect(await settler.settle(folder, 1000)).toEqual([CODEX_LEFTOVERS_MSG]);
    expect(guard.blocked(folder)).toBe(true);
    st.running = 1; // the turn about to start is counted
    expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
    expect(guard.blocked(folder)).toBe(true);
    expect(st.calls.at(-1)).toEqual([1000, 0]);
    st.answer = "ended";
    ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
    expect(guard.blocked(folder)).toBe(false);
    expect((await guard.before(folder, baseOf(d, folder))).ok).toBe(true);
    expect(CODEX_LEFTOVERS_STILL_MSG).toBe("Something an earlier Codex code turn in this folder started may still be running, and the bridge could not end it, so this turn was not started. Restart the computer, then send your message again.");
    expect(CODEX_LEFTOVERS_WAIT_MSG).toBe("The bridge still has to end what an earlier Codex code turn in this folder started, so this turn was not started. Send your message again when your other Codex code turns have finished.");
    await removeTestDir(d);
  });

  it("b: the start passed to end on a later settle is the earliest failed start until an 'ended' clears it; after that the later turn's own start", async () => {
    const { d, folder } = setup("w4b"); const st = mkSt("failed"); const { settler } = rig(d, st);
    await settler.settle(folder, 1000);
    await settler.settle(path.join(d, "other"), 5000);
    expect(st.calls.map((c) => c[0])).toEqual([1000, 1000]);
    expect(settler.pending()).toBe(2);
    st.answer = "ended";
    await settler.settle(path.join(d, "third"), 9000);
    expect(st.calls.at(-1)[0]).toBe(1000);
    expect(settler.pending()).toBe(0);
    await settler.settle(path.join(d, "fourth"), 12000);
    expect(st.calls.at(-1)[0]).toBe(12000);
    await removeTestDir(d);
  });

  it("c: a new settler and guard on the same root read the record and the block and behave as in (a)", async () => {
    const { d, folder } = setup("w4c"); const st1 = mkSt("failed"); const r1 = rig(d, st1);
    await r1.settler.settle(folder, 1000);
    expect(JSON.parse(fs.readFileSync(path.join(r1.root, "leftovers.json"), "utf8"))).toEqual({ since: 1000, alive: [], folders: [folder] });
    if (process.platform !== "win32") expect(fs.statSync(path.join(r1.root, "leftovers.json")).mode & 0o777).toBe(0o600);
    const st2 = mkSt("failed"); st2.running = 1; const r2 = rig(d, st2);
    expect(r2.settler.pending()).toBe(1);
    expect(bare(await r2.guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
    expect(st2.calls).toEqual([[1000, 0]]);
    st2.answer = "ended";
    ranWithNote(bare(await r2.guard.before(folder, baseOf(d, folder))));
    expect((await r2.guard.before(folder, baseOf(d, folder))).ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(r2.root, "leftovers.json"), "utf8"))).toEqual({ since: null, alive: [], folders: [] });
    await removeTestDir(d);
  });

  it("d: another turn running at retry() refuses with WAIT, the block stays and end is not called", async () => {
    const { d, folder } = setup("w4d"); const st = mkSt("failed"); const { guard, settler } = rig(d, st);
    await settler.settle(folder, 1000);
    st.calls.length = 0; st.running = 2; // the current turn and one more
    expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_WAIT_MSG });
    expect(guard.blocked(folder)).toBe(true);
    expect(st.calls).toEqual([]);
    await removeTestDir(d);
  });

  it("e: a block with another reason is not touched by the dep", async () => {
    const { d, folder } = setup("w4e"); const st = mkSt("failed"); const { guard } = rig(d, st);
    for (const why of ["after-failed", "time"]) {
      guard.block(folder, why);
      ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
      expect(st.calls).toEqual([]);
    }
    await removeTestDir(d);
  });

  it("f: not Windows: end is never remembered, retry says none, no leftovers.json is written", async () => {
    const d = tmpDir("w4f"); const root = path.join(d, "q"); const calls = [];
    for (const platform of ["linux", "darwin"]) {
      const st = createCodexLeftoverSettler({ platform, root, running: () => 1, block: () => {}, end: async (s, o) => { calls.push([s, o]); return E("skipped"); }, endAlive: async () => E("ended") });
      expect(await st.settle("/x", 1)).toEqual([]);
      expect(st.pending()).toBe(0);
      expect(await st.retry()).toBe("none");
    }
    const failing = createCodexLeftoverSettler({ platform: "linux", root, running: () => 0, block: () => {}, end: async () => E("failed", [{ pid: 4, created: "5" }]), endAlive: async () => E("ended") });
    await failing.settle("/x", 1);
    expect(fs.existsSync(path.join(root, "leftovers.json"))).toBe(false);
    await removeTestDir(d);
  });

  it("g: a corrupt leftovers.json is read as empty and logged once; a missing one is not logged", async () => {
    const d = tmpDir("w4g"); const root = path.join(d, "q"); fs.mkdirSync(root, { recursive: true });
    const logs = [];
    createCodexLeftoverSettler({ platform: "win32", root, log: (l) => logs.push(l), running: () => 0, block: () => {}, end: async () => E("ended"), endAlive: async () => E("ended") });
    expect(logs).toEqual([]);
    fs.writeFileSync(path.join(root, "leftovers.json"), "{not json");
    const st = createCodexLeftoverSettler({ platform: "win32", root, log: (l) => logs.push(l), running: () => 0, block: () => {}, end: async () => E("ended"), endAlive: async () => E("ended") });
    expect(st.pending()).toBe(0);
    expect(await st.retry()).toBe("none");
    expect(logs).toHaveLength(1);
    await removeTestDir(d);
  });
});

describe("S-WIN2d-5: a retry ends only the processes that were left", () => {
  const P = process.platform === "win32" ? "win32" : "linux";
  const A = { pid: 4242, created: "639000000000000001" };
  const B = { pid: 777, created: "639000000000000002" };
  const baseOf = (d, folder) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")] });
  const bare = (r) => (r.ok ? r : { ok: false, error: r.error.split("\n\n")[0] });
  const setup = (name) => { const d = tmpDir(name); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt")); return { d, folder }; };
  /** One guard and one settler on one root; `st` scripts the answers and records the calls of `end` and `endAlive`. */
  const rig = (d, st, logs = []) => {
    const root = path.join(d, "q");
    let settler = null;
    const guard = createCodexFolderGuard({ platform: P, quarantineRoot: root, log: () => {}, leftovers: () => (settler ? settler.retry() : Promise.resolve("none")), profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh }) });
    settler = createCodexLeftoverSettler({
      platform: "win32", root, log: (l) => logs.push(l), running: () => st.running, block: (f) => guard.block(f, "leftovers"),
      end: async (since, others) => { st.ends.push([since, others]); return others > 0 ? E("skipped") : st.endAnswer(); },
      endAlive: async (pids) => { st.aliveCalls.push(pids.map((p) => ({ ...p }))); return st.aliveAnswer(pids); },
    });
    return { guard, settler, root };
  };
  const mkSt = () => ({ running: 0, ends: [], aliveCalls: [], gone: new Set(), endAnswer: () => E("failed", [A, B]),
    aliveAnswer(pids) { const left = pids.filter((p) => !this.gone.has(p.pid)); return E(left.length ? "failed" : "ended", left); } });

  it("a: endCodexTurnLeftovers parses ALIVE lines and LEFT n; a count mismatch is 'failed' with alive []; garbage lines are ignored", async () => {
    const log = [];
    const go = (out) => endCodexTurnLeftovers({ platform: "win32", startedAtMs: 1, otherTurnsRunning: 0, run: async () => out, log: (l) => log.push(l) });
    expect(await go("ALIVE 4242 639000000000000001\r\nALIVE 777 639000000000000002\r\nLEFT 2\r\n")).toEqual({ answer: "failed", alive: [A, B] });
    expect(await go("noise\nALIVE x 5\nALIVE 12 3 4\nALIVE 9 8 x\nALIVE 4242 639000000000000001\nLEFT 1")).toEqual({ answer: "failed", alive: [A] });
    expect(await go("LEFT 0")).toEqual({ answer: "ended", alive: [] });
    expect(await go("ALIVE 4242 639000000000000001\nLEFT 2")).toEqual({ answer: "failed", alive: [] }); // fewer lines than the count
    expect(await go("ALIVE 4242 639000000000000001\nALIVE 777 639000000000000002\nLEFT 1")).toEqual({ answer: "failed", alive: [] }); // more lines than the count
    expect(await go("ALIVE 4242 639000000000000001\nLEFT 1\ntrailing")).toEqual({ answer: "failed", alive: [] }); // LEFT is not the last line
    expect(await go("")).toEqual({ answer: "failed", alive: [] });
    expect(await endCodexTurnLeftovers({ platform: "win32", startedAtMs: 1, otherTurnsRunning: 0, run: async () => { throw new Error("denied"); } })).toEqual({ answer: "failed", alive: [] });
    expect(await endCodexTurnLeftovers({ platform: "linux", startedAtMs: 1, otherTurnsRunning: 0, run: async () => "x" })).toEqual({ answer: "skipped", alive: [] });
    expect(log.join(" ")).toContain("does not match its own count");
    // the script prints the survivors before the count
    let script = "";
    await endCodexTurnLeftovers({ platform: "win32", startedAtMs: 1, otherTurnsRunning: 0, run: async (f, a) => { script = a.at(-1); return "LEFT 0"; } });
    expect(script).toContain('Write-Output ("ALIVE " + $p.ProcessId + " " + $p.CreationDate.ToUniversalTime().Ticks)');
    expect(script.indexOf("ALIVE ")).toBeLessThan(script.lastIndexOf('Write-Output ("LEFT "'));
  });

  it("b: endCodexProcesses builds its script from integers only; a bad pid like 1;calc is dropped and logged; the owner and the creation time are checked", async () => {
    const log = []; const calls = [];
    const run = async (file, args) => { calls.push([file, args]); return "LEFT 0\r\n"; };
    const r = await endCodexProcesses({ platform: "win32", pids: [A, { pid: "1;calc", created: "5" }, { pid: 5, created: "1;calc" }, { pid: 6, created: "1".repeat(21) }, { pid: -3, created: "5" }, { pid: 1.5, created: "5" }, B, A], env: { SystemRoot: "C:\\Windows" }, run, log: (l) => log.push(l) });
    expect(r).toEqual({ answer: "ended", alive: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    const script = calls[0][1].at(-1);
    expect(script).not.toContain("calc");
    expect(script).toContain("[pscustomobject]@{P=4242;T='639000000000000001'}, [pscustomobject]@{P=777;T='639000000000000002'}"); // each pair once, nothing else
    expect(script.match(/P=\d+;T='\d+'/g)).toHaveLength(2);
    expect(script).toContain("-like 'CodexSandbox*'");
    expect(script).toContain("Ticks.ToString() -eq $w.T");
    expect(script).toContain("Stop-Process -Id");
    expect(script).toContain("Start-Sleep -Milliseconds 2000");
    expect(script.replaceAll(codexOwnerPs("$p"), "").replaceAll(codexOwnerPs("$q"), "")).not.toMatch(/SilentlyContinue|taskkill|CreationDate -ge/); // S-WIN2d-7a: the only SilentlyContinue is the one inside the owner guard
    expect(log.filter((l) => l.includes("was dropped"))).toHaveLength(5);
    // not Windows: nothing runs; nothing valid: nothing runs
    calls.length = 0;
    expect(await endCodexProcesses({ platform: "linux", pids: [A], run })).toEqual({ answer: "skipped", alive: [] });
    expect(await endCodexProcesses({ platform: "win32", pids: [{ pid: "x", created: "1" }], run })).toEqual({ answer: "ended", alive: [] });
    expect(calls).toHaveLength(0);
    // the answers: a survivor, no answer, a throw
    expect(await endCodexProcesses({ platform: "win32", pids: [A, B], run: async () => "ALIVE 777 639000000000000002\nLEFT 1" })).toEqual({ answer: "failed", alive: [B] });
    expect(await endCodexProcesses({ platform: "win32", pids: [A, B], run: async () => "ALIVE 1 2\nLEFT 1" })).toEqual({ answer: "failed", alive: [A, B] }); // a line for a process nobody asked about is not trusted
    expect(await endCodexProcesses({ platform: "win32", pids: [A, B], run: async () => "garbage" })).toEqual({ answer: "failed", alive: [A, B] });
    expect(await endCodexProcesses({ platform: "win32", pids: [A, B], run: async () => { throw new Error("denied"); } })).toEqual({ answer: "failed", alive: [A, B] });
  });

  it("c: a failed settle with two survivors stores them; retry() ends exactly those two and never the time-based end; the folder stays refused while one is alive; ended, then it goes on with the note once, then it runs", async () => {
    const { d, folder } = setup("w5c"); const st = mkSt(); const { guard, settler, root } = rig(d, st);
    expect(await settler.settle(folder, 1000)).toEqual([CODEX_LEFTOVERS_MSG]);
    expect(guard.blocked(folder)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(root, "leftovers.json"), "utf8"))).toEqual({ since: null, alive: [A, B], folders: [folder] }); // no `since` from this failure
    st.ends.length = 0; st.running = 1;
    expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
    expect(st.aliveCalls).toEqual([[A, B]]);
    expect(st.ends).toEqual([]); // the time-based end is not called
    st.gone.add(4242); // one of the two is gone
    expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
    expect(st.aliveCalls.at(-1)).toEqual([A, B]);
    expect(JSON.parse(fs.readFileSync(path.join(root, "leftovers.json"), "utf8")).alive).toEqual([B]);
    expect(guard.blocked(folder)).toBe(true);
    st.gone.add(777);
    ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
    expect(st.aliveCalls.at(-1)).toEqual([B]);
    expect(st.ends).toEqual([]);
    expect(guard.blocked(folder)).toBe(false);
    expect((await guard.before(folder, baseOf(d, folder))).ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(root, "leftovers.json"), "utf8"))).toEqual({ since: null, alive: [], folders: [] });
    expect(st.aliveCalls).toHaveLength(3);
    // a survivor already stored is not stored twice
    const st2 = mkSt(); const r2 = rig(tmpDir("w5c2"), st2);
    await r2.settler.settle("/x", 1); await r2.settler.settle("/y", 2);
    expect(JSON.parse(fs.readFileSync(path.join(r2.root, "leftovers.json"), "utf8")).alive).toEqual([A, B]);
    await removeTestDir(d);
  });

  it("c2: a later settle that ends cleanly also ends the stored survivors, and keeps the block when they are still alive", async () => {
    const { d, folder } = setup("w5c3"); const st = mkSt(); const { guard, settler } = rig(d, st);
    await settler.settle(folder, 1000);
    st.endAnswer = () => E("ended");
    expect(await settler.settle(folder, 5000)).toEqual([CODEX_LEFTOVERS_MSG]); // B and A are still alive
    expect(guard.blocked(folder)).toBe(true);
    expect(settler.pending()).toBe(1);
    st.gone.add(4242); st.gone.add(777);
    expect(await settler.settle(folder, 6000)).toEqual([]);
    expect(settler.pending()).toBe(0);
    expect(guard.blocked(folder)).toBe(true); // the guard's own block stays until its next check; the settler's record is clear
    await removeTestDir(d);
  });

  it("d: a failed settle with an empty alive (the list itself failed) falls back to since; retry() calls end(since, 0) and no endAlive", async () => {
    const { d, folder } = setup("w5d"); const st = mkSt(); st.endAnswer = () => E("failed", []); const { guard, settler, root } = rig(d, st);
    expect(await settler.settle(folder, 1000)).toEqual([CODEX_LEFTOVERS_MSG]);
    expect(JSON.parse(fs.readFileSync(path.join(root, "leftovers.json"), "utf8"))).toEqual({ since: 1000, alive: [], folders: [folder] });
    st.ends.length = 0; st.running = 1;
    expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
    expect(st.ends).toEqual([[1000, 0]]);
    expect(st.aliveCalls).toEqual([]);
    // the retry names survivors this time: the exact pairs replace the reach-back
    st.endAnswer = () => E("failed", [A]);
    expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
    expect(JSON.parse(fs.readFileSync(path.join(root, "leftovers.json"), "utf8"))).toEqual({ since: null, alive: [A], folders: [folder] });
    st.ends.length = 0; st.gone.add(4242);
    ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
    expect(st.ends).toEqual([]);
    await removeTestDir(d);
  });

  it("d2: an overlap's since is kept when a failure names survivors; retry ends the survivors and then reaches back from that since", async () => {
    const { d, folder } = setup("w5d2"); const st = mkSt(); const { settler, root } = rig(d, st);
    st.running = 1; await settler.settle(folder, 700); // skipped: remembered with since 700
    st.running = 0;
    expect(await settler.settle(folder, 900)).toEqual([CODEX_LEFTOVERS_MSG]);
    expect(JSON.parse(fs.readFileSync(path.join(root, "leftovers.json"), "utf8"))).toEqual({ since: 700, alive: [A, B], folders: [folder] });
    st.ends.length = 0; st.running = 1; st.endAnswer = () => E("ended"); st.gone.add(4242); st.gone.add(777);
    expect(await settler.retry()).toBe("ended");
    expect(st.aliveCalls.at(-1)).toEqual([A, B]);
    expect(st.ends).toEqual([[700, 0]]);
    await removeTestDir(d);
  });

  it("e: restart: a new settler on the same root reads alive and since", async () => {
    const { d, folder } = setup("w5e"); const st1 = mkSt(); st1.endAnswer = () => E("failed", [A]); const r1 = rig(d, st1);
    st1.running = 1; await r1.settler.settle("/other", 300); st1.running = 0;
    await r1.settler.settle(folder, 1000);
    const st2 = mkSt(); st2.running = 1; const r2 = rig(d, st2);
    expect(r2.settler.pending()).toBe(2);
    st2.endAnswer = () => E("ended");
    st2.gone.add(4242);
    expect(await r2.settler.retry()).toBe("ended");
    expect(st2.aliveCalls).toEqual([[A]]);
    expect(st2.ends).toEqual([[300, 0]]);
    expect(JSON.parse(fs.readFileSync(path.join(r2.root, "leftovers.json"), "utf8"))).toEqual({ since: null, alive: [], folders: [] });
    await removeTestDir(d);
  });

  it("f: an old leftovers.json without alive is read as alive []; bad items are dropped, good ones kept", async () => {
    const d = tmpDir("w5f"); const root = path.join(d, "q"); fs.mkdirSync(root, { recursive: true });
    const mk = () => { const st = mkSt(); st.running = 1; return { st, ...rig(d, st) }; };
    fs.writeFileSync(path.join(root, "leftovers.json"), JSON.stringify({ since: 500, folders: ["/a"] }));
    const old = mk();
    expect(old.settler.pending()).toBe(1);
    expect(await old.settler.retry()).toBe("failed"); // end(500, 0) answers failed with A and B here
    expect(old.st.aliveCalls).toEqual([]);
    expect(old.st.ends).toEqual([[500, 0]]);
    fs.writeFileSync(path.join(root, "leftovers.json"), JSON.stringify({ since: null, folders: ["/a"], alive: [A, { pid: "1;calc", created: "5" }, { pid: 3, created: "x" }, null, 7, { pid: 5 }, { pid: 0, created: "1" }, { pid: 9, created: "1".repeat(21) }, B] }));
    const bad = mk(); bad.st.gone.add(4242); bad.st.gone.add(777);
    expect(await bad.settler.retry()).toBe("ended");
    expect(bad.st.aliveCalls).toEqual([[A, B]]);
    fs.writeFileSync(path.join(root, "leftovers.json"), JSON.stringify({ since: null, folders: ["/a"], alive: "nope" }));
    const none = mk();
    expect(await none.settler.retry()).toBe("none");
    await removeTestDir(d);
  });

  it("g: not Windows: nothing is written, nothing is called", async () => {
    const d = tmpDir("w5g"); const root = path.join(d, "q"); const calls = [];
    for (const platform of ["linux", "darwin"]) {
      const st = createCodexLeftoverSettler({ platform, root, running: () => 1, block: () => calls.push("block"), end: async () => { calls.push("end"); return E("skipped"); }, endAlive: async () => { calls.push("alive"); return E("failed", [A]); } });
      await st.settle("/x", 1);
      expect(st.pending()).toBe(0);
      expect(await st.retry()).toBe("none");
      const failing = createCodexLeftoverSettler({ platform, root, running: () => 0, block: () => {}, end: async () => E("failed", [A]), endAlive: async () => { calls.push("alive"); return E("failed", [A]); } });
      await failing.settle("/x", 1);
    }
    expect(calls.filter((c) => c === "alive")).toEqual([]);
    expect(fs.existsSync(path.join(root, "leftovers.json"))).toBe(false);
    expect(await endCodexProcesses({ platform: "darwin", pids: [A], run: async () => { calls.push("run"); return "LEFT 0"; } })).toEqual({ answer: "skipped", alive: [] });
    expect(calls).not.toContain("run");
    await removeTestDir(d);
  });
});

describe("S-WIN2d-6: the Windows self-test does not run while a sandbox process can write its result", () => {
  const ST_LAUNCH = { command: process.execPath, prefix: [FAKE_CODEX] };
  const NONE = async () => "LEFT 0\n";
  const SOME = async () => "ALIVE 4242 639000000000000001\nLEFT 1\n";
  const sandboxStarts = (log) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === "boot" && r.argv.includes("sandbox") && r.argv.includes("--")) : []);
  /** The self-test on a faked win32 with the stand-in; `over` replaces any input. */
  const win = (d, over = {}, envOver = {}) => codexSelfTest({
    launch: ST_LAUNCH, version: "0.174.0", settleMs: 80, platform: "win32", tmpRoot: d,
    env: { PATH: process.env.PATH, TMPDIR: d, ...PRIVATE_ENV, ...envOver }, keepEnv: ["FAKE_CODEX_SELFTEST", "FAKE_CODEX_SELFTEST_LOG", "FAKE_CODEX_WIN_READINESS", "FAKE_CODEX_VERSION"], seedRun: PRIVATE_ICACLS, ...over,
  });
  const cleanup = async (d) => { resetCodexSelfTestCache(); await removeTestDir(d); };

  it("listCodexSandboxProcesses: the script has the owner filter and no creation-time filter and no stop; it parses strictly; other systems never run it", async () => {
    const seen = [];
    const ok = await listCodexSandboxProcesses({ platform: "win32", run: async (f, a) => { seen.push(a[a.length - 1]); return "noise\nALIVE 4242 639000000000000001\nALIVE 9 5\nLEFT 2\n"; } });
    expect(ok).toEqual({ ok: true, alive: [{ pid: 4242, created: "639000000000000001" }, { pid: 9, created: "5" }] });
    expect(seen[0]).toContain("-like 'CodexSandbox*'");
    expect(seen[0]).toContain("catch { if (Get-Process -Id $q.ProcessId -ErrorAction SilentlyContinue) { throw }"); // a vanished process is skipped, a failure of a living one is not
    expect(seen[0]).not.toMatch(/CreationDate\.ToUniversalTime\(\) -ge|Stop-Process|\$since/);
    expect(await listCodexSandboxProcesses({ platform: "win32", run: async () => "ALIVE 1 2\nLEFT 2\n" })).toEqual({ ok: false });
    expect(await listCodexSandboxProcesses({ platform: "win32", run: async () => "garbage" })).toEqual({ ok: false });
    expect(await listCodexSandboxProcesses({ platform: "win32", run: async () => { throw new Error("no rights"); } })).toEqual({ ok: false });
    expect(await listCodexSandboxProcesses({ platform: "win32", run: NONE })).toEqual({ ok: true, alive: [] });
    const calls = [];
    for (const platform of ["linux", "darwin"]) expect(await listCodexSandboxProcesses({ platform, run: async () => { calls.push(1); return "LEFT 9"; } })).toEqual({ ok: true, alive: [] });
    expect(calls).toEqual([]);
  });

  it("a: a listed sandbox process before Part 2 is `unfinished` with that reason, and no sandboxed command is started", async () => {
    const d = tmpDir("w6a"); const log = path.join(d, "st.log"); const logs = [];
    const r = await win(d, { listRun: SOME, log: (l) => logs.push(l) }, { FAKE_CODEX_SELFTEST_LOG: log });
    expect(r).toEqual({ ok: false, reason: "a Codex sandbox process is running", kind: "unfinished" });
    expect(sandboxStarts(log)).toEqual([]);
    expect(logs.join("\n")).toContain("1 Codex sandbox process(es)");
    expect(logs.join("\n")).not.toContain("4242");
    await cleanup(d);
  });

  it("b: a process that appears at the second list discards the result: `unfinished`, where the same run with an empty second list is judged (the stand-in's verdict on win32 is unsafe)", async () => {
    const d = tmpDir("w6b"); const log = path.join(d, "st.log");
    let n = 0;
    const second = async () => (++n >= 2 ? SOME() : NONE());
    const r = await win(d, { listRun: second }, { FAKE_CODEX_SELFTEST_LOG: log });
    expect(sandboxStarts(log)).toHaveLength(1);
    expect(r).toEqual({ ok: false, reason: "a Codex sandbox process is running", kind: "unfinished" });
    const d2 = tmpDir("w6b2");
    const judged = await win(d2, { listRun: NONE });
    expect(judged.reason ?? "").not.toBe("a Codex sandbox process is running"); // judged: the stand-in says unsafe on Linux and macOS hosts and passes on a real Windows host (an all-safe result)
    if (WIN) expect(judged).toEqual({ ok: true });
    await cleanup(d); await cleanup(d2);
  });

  it("c: busy() above 0 before Part 2, and after the command, are both `unfinished` with the busy reason; busy is not asked off Windows", async () => {
    const d = tmpDir("w6c"); const log = path.join(d, "st.log");
    expect(await win(d, { listRun: NONE, busy: () => 1 }, { FAKE_CODEX_SELFTEST_LOG: log })).toEqual({ ok: false, reason: "another Codex code turn is running", kind: "unfinished" });
    expect(sandboxStarts(log)).toEqual([]);
    const d2 = tmpDir("w6c2"); const log2 = path.join(d2, "st.log");
    let busy = 0;
    const after = await win(d2, { listRun: async () => { const o = await NONE(); return o; }, busy: () => busy }, { FAKE_CODEX_SELFTEST_LOG: log2 });
    expect(after.reason).not.toBe("another Codex code turn is running");
    // busy turns on once the sandboxed command has started
    const d3 = tmpDir("w6c3"); const log3 = path.join(d3, "st.log");
    const late = await win(d3, { listRun: NONE, busy: () => (sandboxStarts(log3).length > 0 ? 1 : 0) }, { FAKE_CODEX_SELFTEST_LOG: log3 });
    expect(sandboxStarts(log3)).toHaveLength(1);
    expect(late).toEqual({ ok: false, reason: "another Codex code turn is running", kind: "unfinished" });
    let asked = 0;
    const lin = tmpDir("w6c4");
    const linRes = await codexSelfTest({ launch: ST_LAUNCH, version: "0.174.0", settleMs: 80, platform: "linux", tmpRoot: lin, env: { PATH: process.env.PATH, TMPDIR: lin }, keepEnv: [], busy: () => { asked++; return 5; }, listRun: async () => { asked++; return "LEFT 3"; }, hold: () => { asked++; return () => {}; } });
    if (!WIN) expect(linRes).toEqual({ ok: true }); // a Windows host cannot run the Linux flavour of the stand-in
    expect(asked).toBe(0);
    await cleanup(d); await cleanup(d2); await cleanup(d3); await cleanup(lin);
  });

  it("d: a list that fails (raises, no answer, count mismatch) is `unfinished` with the sandbox-process reason, before and after", async () => {
    for (const bad of [async () => { throw new Error("no WMI"); }, async () => "", async () => "ALIVE 1 2\nLEFT 3\n"]) {
      const d = tmpDir("w6d"); const log = path.join(d, "st.log");
      expect(await win(d, { listRun: bad }, { FAKE_CODEX_SELFTEST_LOG: log })).toEqual({ ok: false, reason: "a Codex sandbox process is running", kind: "unfinished" });
      expect(sandboxStarts(log)).toEqual([]);
      const d2 = tmpDir("w6d2"); let n = 0;
      expect((await win(d2, { listRun: async () => (++n === 1 ? NONE() : bad()) })).reason).toBe("a Codex sandbox process is running");
      await cleanup(d); await cleanup(d2);
    }
  });

  it("d2: one failed list is tried once more; a second list that works is used", async () => {
    const d = tmpDir("w6d3"); let n = 0;
    const r = await win(d, { listRun: async () => { if (++n === 1) throw new Error("busy"); return "LEFT 0\n"; } });
    expect(r.reason ?? "").not.toBe("a Codex sandbox process is running");
    await cleanup(d);
  });

  it("e: `unfinished` is not cached: codexSelfTestFor runs the test again at the next call", async () => {
    const { codexSelfTestFor } = await import("../bridge/bridge.mjs");
    const d = tmpDir("w6e"); const logs = []; let lists = 0;
    const input = { launch: ST_LAUNCH, version: "0.174.0", settleMs: 80, platform: "win32", tmpRoot: d, env: { PATH: process.env.PATH, TMPDIR: d, ...PRIVATE_ENV }, seedRun: PRIVATE_ICACLS, keepEnv: [], listRun: async () => { lists++; return SOME(); }, log: (l) => logs.push(l) };
    const one = await codexSelfTestFor(input);
    const two = await codexSelfTestFor(input);
    expect(one.kind).toBe("unfinished");
    expect(two.kind).toBe("unfinished");
    expect(lists).toBe(2);
    expect(logs.filter((l) => l.startsWith("codex self-test did not finish"))).toHaveLength(2);
    await cleanup(d);
  });

  it("g: the slot is taken after the last busy look and before the command, kept through the second look, and released at the end, also when the run is `unfinished`", async () => {
    const d = tmpDir("w6g"); const log = path.join(d, "st.log"); const ev = [];
    await win(d, { listRun: async () => { ev.push("list"); return NONE(); }, busy: () => { ev.push("busy"); return 0; }, hold: () => { ev.push("hold"); return () => ev.push("release"); } }, { FAKE_CODEX_SELFTEST_LOG: log });
    const h = ev.indexOf("hold");
    expect(h).toBeGreaterThan(-1);
    expect(ev.slice(0, h)).toEqual(["busy", "list", "busy"]); // busy, list, busy, then the slot with no wait between
    expect(ev.indexOf("list", h)).toBeGreaterThan(h); // the second look is after the hold
    expect(ev.at(-1)).toBe("release");
    expect(ev.filter((e) => e === "release")).toHaveLength(1);
    const d2 = tmpDir("w6g2"); const ev2 = [];
    await win(d2, { listRun: SOME, hold: () => { ev2.push("hold"); return () => ev2.push("release"); } });
    expect(ev2).toEqual([]); // blocked before the slot: nothing taken
    await cleanup(d); await cleanup(d2);
  });

  it("g: createCodexGate: a turn waits while a slot is held and is counted when it is released; the wait ends with false at the limit and when the bridge closes; busy counts only those that passed", async () => {
    expect(CODEX_PART2_WAIT_MS).toBe(120_000);
    const g = createCodexGate({ maxWaitMs: 5000 });
    expect(g.busy()).toBe(0);
    const release = g.take();
    let passed = null;
    const p = g.pass().then((v) => { passed = v; return v; });
    await delay(60);
    expect(passed).toBe(null);
    expect(g.busy()).toBe(0); // a waiting turn is not busy
    release(); release(); // a second release changes nothing
    expect(await p).toBe(true);
    expect(g.busy()).toBe(1);
    g.leave();
    expect(g.busy()).toBe(0);
    g.leave();
    expect(g.busy()).toBe(0);
    const slow = createCodexGate({ maxWaitMs: 120 });
    const r2 = slow.take();
    expect(await slow.pass()).toBe(false);
    expect(slow.busy()).toBe(0);
    r2();
    let closing = false;
    const c = createCodexGate({ maxWaitMs: 5000, closing: () => closing });
    const r3 = c.take(); const r4 = c.take();
    const cp = c.pass();
    closing = true; r3(); // another slot is still held: the wake finds the bridge closing
    expect(await cp).toBe(false);
    r4();
  });
});

// ---------------------------------------------------------------- S-WIN2d-7a
describe("S-WIN2d-7a", () => {
  const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  const linux = (home, over = {}) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: path.join(home, "proj"), home: [home], platform: "linux", codexHome: [path.join(home, ".codex")], ...over });
  const has = (p, k) => p.denied.includes(k);
  const BRIDGE = ".gilb-claude-code-bridge";

  itNoWin("A1 (a): no folder exists: no overlap, and the profile keeps its patterns", async () => {
    const home = tmpDir("a1a");
    try {
      const p = linux(home);
      expect(p.refused).toBeUndefined();
      expect(codexDenyOverlaps(p, isDir)).toEqual([]);
      expect(has(p, path.join(home, ".claude*"))).toBe(true);
      expect(has(p, path.join(home, ".gilb*"))).toBe(true);
    } finally { await removeTestDir(home); }
  });

  itNoWin("A1 (b): ~/.claude, the bridge's state folder and ~/.gilb-connector exist with a file inside: no overlap; the three stay denied as literals", async () => {
    const home = tmpDir("a1b");
    try {
      for (const d of [".claude", BRIDGE, ".gilb-connector"]) put(path.join(home, d, "x.json"));
      const p = linux(home);
      expect(p.refused).toBeUndefined();
      expect(codexDenyOverlaps(p, isDir)).toEqual([]);
      for (const d of [".claude", BRIDGE, ".gilb-connector"]) { expect(has(p, path.join(home, d))).toBe(true); expect(p.filesystem[path.join(home, d)]).toBe("none"); }
      // the patterns that matched them are gone from every carrier
      const gone = [".claude*", ".claude*/**", `${BRIDGE}*`, `${BRIDGE}*/**`, ".gilb*", ".gilb*/**", ".gilb-connector*", ".gilb-connector*/**"].map((g) => path.join(home, g));
      for (const g of gone) { expect(has(p, g)).toBe(false); expect(g in p.filesystem).toBe(false); expect(g in p.threadConfig.permissions[p.name].filesystem).toBe(false); }
      const sent = p.args.join("\u0000") + JSON.stringify(p.threadConfig);
      for (const bit of [".claude*", ".gilb*", `${BRIDGE}*`, ".gilb-connector*"]) expect(sent).not.toContain(bit);
    } finally { await removeTestDir(home); }
  });

  itNoWin("A1 (c): a custom state folder passed through stateDeny is covered too", async () => {
    const home = tmpDir("a1c");
    try {
      put(path.join(home, ".gilb-mystate", "access-limits.json"));
      const p = linux(home, { stateDeny: [path.join(home, ".gilb-mystate")] });
      expect(codexDenyOverlaps(p, isDir)).toEqual([]);
      expect(has(p, path.join(home, ".gilb-mystate"))).toBe(true);
      expect(has(p, path.join(home, ".gilb*"))).toBe(false);
      // a state-folder pattern the bridge itself sends is dropped by the same rule when it matches an existing literal folder
      const q = linux(home, { stateDeny: [path.join(home, ".gilb-mystate"), path.join(home, ".gilb-mystate*")] });
      expect(codexDenyOverlaps(q, isDir)).toEqual([]);
    } finally { await removeTestDir(home); }
  });

  itNoWin("A1 (d): ~/.config and ~/.ssh exist: no overlap (they had no pattern); both stay literals", async () => {
    const home = tmpDir("a1d");
    try {
      put(path.join(home, ".config", "x.json")); put(path.join(home, ".ssh", "known_hosts"));
      const p = linux(home);
      expect(codexDenyOverlaps(p, isDir)).toEqual([]);
      expect(has(p, path.join(home, ".config"))).toBe(true);
      expect(has(p, path.join(home, ".ssh"))).toBe(true);
      // every other literal of the Linux list, made as a folder with a file, still leaves no overlap
      const all = linux(home).denied.filter((k) => !k.includes("*"));
      for (const k of all) if (k.startsWith(home + "/")) put(path.join(k, "f"));
      expect(codexDenyOverlaps(linux(home), isDir)).toEqual([]);
    } finally { await removeTestDir(home); }
  });

  it("A1: the guard sees an overlap when there is one (a pattern over an existing literal folder)", () => {
    const only = (k) => k === "/h/.claude" || k === "/h/.claude*" || k === "/h/.claude*/**" || k === "/h/.claude-*";
    const bad = codexDenyOverlaps({ denied: ["/h/.claude", "/h/.claude*", "/h/.claude*/**", "/h/.claude-*", "/h/.claude.json"] }, only);
    expect(bad.map((x) => x.pattern).sort()).toEqual(["/h/.claude*", "/h/.claude*/**"]);
  });

  itNoWin("A2: with ~/.claude a folder the profile has no .claude* but has .claude-* and .claude.*; with it absent .claude* stays", async () => {
    const home = tmpDir("a2");
    try {
      const absent = linux(home);
      expect(has(absent, path.join(home, ".claude*"))).toBe(true);
      expect(has(absent, path.join(home, ".claude-*"))).toBe(true);
      put(path.join(home, ".claude", "x.json"));
      const p = linux(home);
      for (const g of [".claude*", ".claude*/**"]) expect(has(p, path.join(home, g))).toBe(false);
      for (const g of [".claude-*", ".claude-*/**", ".claude.*", ".claude.*/**"]) { expect(has(p, path.join(home, g))).toBe(true); expect(p.filesystem[path.join(home, g)]).toBe("none"); }
      expect(has(p, path.join(home, ".claude.json"))).toBe(true); // a FILE literal beside the pattern is not an overlap (measured)
      // a project folder in a sibling is still refused
      expect(linux(home, { folder: path.join(home, ".claude-other", "p") }).refused).toBeDefined();
      expect(linux(home, { folder: path.join(home, ".claude", "p") }).refused).toBeDefined();
    } finally { await removeTestDir(home); }
  });

  // The Linux and darwin profiles are built from posix folders (a Windows host's own behaviour is the probe run's); the win32 one too (credentialPlaces joins with the HOST's path.join, so a Windows host spells it with backslashes only: pre-existing, and the change is gated on linux).
  itNoWin("A3: the darwin profile is byte for byte what the pin (4b08bb1e) made for the same input", () => {
    const snap = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "codexProfile0901PinMacWin.json"), "utf8"));
    // S-REBUILD-2: the Mac's seven nested wildcard entries are gone; everything else of the pinned profile is the same (the pinned `args` hold the table text, so only the table and the other fields are compared).
    const got = noNet(codexCodeProfile(snap.darwin.input));
    const pinned = snap.darwin.profile;
    expect(JSON.stringify(got.filesystem)).toBe(JSON.stringify(Object.fromEntries(Object.entries(pinned.filesystem).filter(([k]) => !/\*\/\*\*\//.test(k)))));
    expect(got.denied.filter((d) => !/\*\/\*\*\//.test(d))).toEqual(pinned.denied.filter((d) => !/\*\/\*\*\//.test(d)));
    expect(got.args.join(" ")).not.toContain("*/**/");
    expect(codexExtraDeny("darwin")).not.toContain(".gilb-connector"); // only linux got new names
  });
  itNoWin("A3: the win32 profile is byte for byte what the pin (4b08bb1e) made for the same input", () => {
    const snap = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "codexProfile0901PinMacWin.json"), "utf8"));
    expect(JSON.stringify(noNet(codexCodeProfile(snap.win32.input)))).toBe(JSON.stringify(snap.win32.profile));
    expect(codexExtraDeny("win32")).not.toContain(".claude-*");
  });

  itNoWin("A4: ~/.gilb-connector is a Linux literal (not on darwin or win32)", async () => {
    const home = tmpDir("a4");
    try {
      const p = linux(home);
      expect(p.denied).toContain(path.join(home, ".gilb-connector"));
      expect(p.filesystem[path.join(home, ".gilb-connector")]).toBe("none");
      expect(codexExtraDeny("linux")).toContain(".gilb-connector");
      expect(codexExtraDeny("darwin")).not.toContain(".gilb-connector");
    } finally { await removeTestDir(home); }
  });

  it("B1: every Windows script that asks for a process owner catches a process that is gone; the fragment is the one in the source, and no other GetOwner of a process exists", () => {
    const frag = codexOwnerPs("$q");
    expect(frag).toBe("try { $o = Invoke-CimMethod -InputObject $q -MethodName GetOwner } catch { if (Get-Process -Id $q.ProcessId -ErrorAction SilentlyContinue) { throw }; $o = $null }");
    const src = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(src.match(/Invoke-CimMethod/g)).toHaveLength(1); // only inside codexOwnerPs: a new script must use it
    expect(src.match(/-MethodName GetOwner/g)).toHaveLength(1);
  });

  it("B1: the three built scripts contain the guard and no bare GetOwner; `Stop` stays", async () => {
    const seen = [];
    const run = async (f, a) => { seen.push(a[a.length - 1]); return "LEFT 0\n"; };
    await endCodexTurnLeftovers({ platform: "win32", startedAtMs: Date.now(), otherTurnsRunning: 0, run, settleMs: 0 });
    await endCodexProcesses({ platform: "win32", pids: [{ pid: 4242, created: "639000000000000001" }], run, settleMs: 0 });
    await listCodexSandboxProcesses({ platform: "win32", run });
    expect(seen).toHaveLength(3);
    for (const sc of seen) {
      expect(sc).toContain("$ErrorActionPreference='Stop'");
      const calls = sc.match(/Invoke-CimMethod[^;}]*GetOwner/g) ?? [];
      expect(calls.length).toBeGreaterThan(0);
      const guarded = sc.match(/try \{ \$o = Invoke-CimMethod -InputObject \$(q|p) -MethodName GetOwner \} catch \{ if \(Get-Process -Id \$\1\.ProcessId -ErrorAction SilentlyContinue\) \{ throw \}; \$o = \$null \}/g) ?? [];
      expect(guarded).toHaveLength(calls.length);
    }
  });

  (WIN ? it : it.skip)("B2 (Windows): 20 listings of the real ending while short-lived processes start and exit never answer `failed`", async () => {
    const { spawn } = await import("node:child_process");
    let stop = false;
    const churn = (async () => { while (!stop) { await new Promise((r) => { const c = spawn("cmd", ["/c", "exit"], { windowsHide: true, stdio: "ignore" }); c.on("exit", r); c.on("error", r); }); } })();
    const answers = [];
    try {
      for (let n = 0; n < 20; n++) answers.push((await endCodexTurnLeftovers({ platform: "win32", startedAtMs: Date.now() - 60_000, otherTurnsRunning: 0, settleMs: 0 })).answer);
    } finally { stop = true; await churn; }
    expect(answers.filter((a) => a !== "ended")).toEqual([]);
  });
});

describe("S-WIN2d-7b", () => {
  const P = process.platform === "win32" ? "win32" : "linux";
  const TICKS0 = 621355968000000000n;
  const ticksOf = (ms) => String(BigInt(ms) * 10000n + TICKS0);
  const baseOf = (d, folder) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")] });
  const bare = (r) => (r.ok ? r : { ok: false, error: r.error.split("\n\n")[0] });
  const keyOf = (folder) => (P === "win32" ? folder.toLowerCase() : folder);
  const setup = (name) => { const d = tmpDir(name); const folder = path.join(d, "proj"); put(path.join(folder, "a.txt")); return { d, folder, root: path.join(d, "q") }; };
  const SURVIVOR = { pid: 4242, created: "1" };
  /** A guard and a settler (platform win32 for the settler, as in the other rigs) over one quarantine root. `st`: `list` (the fake process list), `stillAlive` (the exact survivors), `listCalls`. */
  const rig = (root, d, st, over = {}) => {
    let settler = null;
    st.listCalls = st.listCalls ?? 0;
    const guard = createCodexFolderGuard({
      platform: P, quarantineRoot: root, log: (l) => (st.logs ??= []).push(l),
      leftovers: (f) => (settler ? settler.retry(f) : Promise.resolve("none")),
      listSandbox: async () => { st.listCalls++; return st.list(); },
      pendingFolders: () => (settler ? settler.pendingFolders() : { folders: [], since: null }),
      profileFor: (f, n, sh) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder: f, home: [path.join(d, "h")], platform: P, codexHome: [path.join(d, "h", ".codex")], nestedTools: n, sharedFiles: sh }),
      ...over,
    });
    settler = createCodexLeftoverSettler({
      platform: st.settlerPlatform ?? "win32", root, running: () => 1, block: (f) => guard.block(f, "leftovers"), log: () => {},
      end: async () => E("failed", st.named === false ? [] : [SURVIVOR]),
      endAlive: async (pids) => { const now = st.stillAlive ? st.stillAlive(pids) : []; return E(now.length ? "failed" : "ended", now); },
    });
    return { guard, settler };
  };
  /** The blocked folder as the first bridge leaves it, then the record is damaged by `damage(root)` and a second bridge starts over the same root. */
  const crashed = async (name, damage, listOf) => {
    const { d, folder, root } = setup(name);
    const st = { list: async () => ({ ok: true, alive: [] }), stillAlive: () => [SURVIVOR] };
    const first = rig(root, d, st);
    expect(await first.settler.settle(folder, 1000)).toEqual([CODEX_LEFTOVERS_MSG]);
    expect(first.guard.blocked(folder)).toBe(true);
    const blockedAt = Date.parse(JSON.parse(fs.readFileSync(path.join(root, "blocked.json"), "utf8"))[keyOf(folder)].split(" ")[1]);
    damage(root);
    const st2 = { list: async () => listOf(blockedAt), stillAlive: () => [SURVIVOR], logs: [] };
    const second = rig(root, d, st2);
    return { d, folder, root, st2, guard: second.guard, settler: second.settler, blockedAt };
  };
  const damages = {
    truncated: (root) => fs.writeFileSync(path.join(root, "leftovers.json"), '{"since":null,"al'),
    empty: (root) => fs.writeFileSync(path.join(root, "leftovers.json"), ""),
    "[]": (root) => fs.writeFileSync(path.join(root, "leftovers.json"), "[]"),
    deleted: (root) => fs.rmSync(path.join(root, "leftovers.json")),
  };

  it("R1: the helper leaves the old file whole when the rename throws, deletes its temp file, and the guard and settler keep the state in memory", async () => {
    const { d, folder, root } = setup("r1");
    try {
      fs.mkdirSync(root, { recursive: true });
      const file = path.join(root, "x.json");
      fs.writeFileSync(file, "OLD");
      let sleeps = 0;
      const eperm = () => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); };
      expect(writeFileAtomicSync(file, "NEW", { rename: eperm, sleep: () => { sleeps++; } })).toBe(false);
      expect(sleeps).toBe(5); // 5 retries, 20 ms apart
      expect(fs.readFileSync(file, "utf8")).toBe("OLD");
      expect(fs.readdirSync(root).filter((n) => n.includes(".tmp-"))).toEqual([]);
      sleeps = 0;
      expect(writeFileAtomicSync(file, "NEW", { rename: () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); }, sleep: () => { sleeps++; } })).toBe(false);
      expect(sleeps).toBe(0); // only EPERM, EBUSY and EACCES are tried again
      // a rename that works on the third try
      let n = 0;
      expect(writeFileAtomicSync(file, "NEW", { rename: (a, b) => { if (++n < 3) eperm(); fs.renameSync(a, b); }, sleep: () => {} })).toBe(true);
      expect(fs.readFileSync(file, "utf8")).toBe("NEW");
      // the guard: a failing write keeps the block in memory; the file is not touched
      const failing = () => false;
      const { guard, settler } = rig(root, d, { list: async () => ({ ok: true, alive: [] }), stillAlive: () => [SURVIVOR] }, { writeFile: failing });
      guard.block(folder, "leftovers");
      expect(guard.blocked(folder)).toBe(true);
      expect(exists(path.join(root, "blocked.json"))).toBe(false);
      expect(settler.pending()).toBe(0);
    } finally { await removeTestDir(d); }
  });

  it("R1b: a temp file left by a crash is never read and is deleted by the next write of that file; a successful write leaves no temp file", async () => {
    const { d, folder, root } = setup("r1b");
    try {
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, "blocked.json.tmp-1-deadbeef"), JSON.stringify({ [keyOf(folder)]: "leftovers 2026-01-01T00:00:00.000Z" }));
      const { guard } = rig(root, d, { list: async () => ({ ok: true, alive: [] }) });
      expect(guard.blocked(folder)).toBe(false); // the temp file is ignored on read
      guard.block(folder, "move");
      expect(fs.readdirSync(root).filter((n) => n.includes(".tmp-"))).toEqual([]);
      expect(JSON.parse(fs.readFileSync(path.join(root, "blocked.json"), "utf8"))[keyOf(folder)]).toMatch(/^move /);
    } finally { await removeTestDir(d); }
  });

  for (const [name, damage] of Object.entries(damages)) {
    it(`R2 (${name}): a lost leftovers.json with a leftovers block and a process older than the block: refused STILL on two asks in a row, the block stays`, async () => {
      const c = await crashed(`r2-${name.replace(/\W/g, "x")}`, damage, (at) => ({ ok: true, alive: [{ pid: 1, created: ticksOf(at - 5000) }, { pid: 2, created: ticksOf(at + 60_000) }] }));
      try {
        for (let i = 0; i < 2; i++) {
          expect(bare(await c.guard.before(c.folder, baseOf(c.d, c.folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
          expect(c.guard.blocked(c.folder)).toBe(true);
        }
        expect(c.st2.listCalls).toBe(2);
        expect(c.st2.logs.join("\n")).toContain("1 Codex sandbox process(es) are older than the block");
        expect(c.st2.logs.join("\n")).not.toContain("4242"); // no pids in the log
      } finally { await removeTestDir(c.d); }
    });
    it(`R3 (${name}): the same with only processes created after the block: goes on with the note, then the next ask runs`, async () => {
      const c = await crashed(`r3-${name.replace(/\W/g, "x")}`, damage, (at) => ({ ok: true, alive: [{ pid: 2, created: ticksOf(at + 60_000) }] }));
      try {
        ranWithNote(bare(await c.guard.before(c.folder, baseOf(c.d, c.folder))));
        expect(c.guard.blocked(c.folder)).toBe(false);
        expect((await c.guard.before(c.folder, baseOf(c.d, c.folder))).ok).toBe(true);
      } finally { await removeTestDir(c.d); }
    });
  }

  it("R2b: a process created at the block time plus 2 s is old; one created later is not", async () => {
    const edge = async (extra) => {
      const c = await crashed("r2b", damages.empty, (at) => ({ ok: true, alive: [{ pid: 1, created: ticksOf(at + extra) }] }));
      try { const r = bare(await c.guard.before(c.folder, baseOf(c.d, c.folder))); return r.ok ? "went on" : r.error; } finally { await removeTestDir(c.d); }
    };
    expect(await edge(2000)).toBe(CODEX_LEFTOVERS_STILL_MSG);
    expect(await edge(2001)).toBe("went on");
  });

  it("R4: the list fails (or throws): STILL and the block stays", async () => {
    for (const bad of [async () => ({ ok: false }), async () => { throw new Error("powershell"); }]) {
      const c = await crashed("r4", damages.deleted, () => ({ ok: false }));
      try {
        c.st2.list = bad;
        for (let i = 0; i < 2; i++) {
          expect(bare(await c.guard.before(c.folder, baseOf(c.d, c.folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
          expect(c.guard.blocked(c.folder)).toBe(true);
        }
      } finally { await removeTestDir(c.d); }
    }
  });

  it("R5 (B2): blocked.json deleted or corrupt while leftovers.json names the folder with a failed survivor: the first ask is refused, never ok", async () => {
    for (const how of ["deleted", "corrupt", "empty object"]) {
      const { d, folder, root } = setup("r5");
      try {
        const st = { list: async () => ({ ok: true, alive: [] }), stillAlive: () => [SURVIVOR] };
        const first = rig(root, d, st);
        await first.settler.settle(folder, 1000);
        const bf = path.join(root, "blocked.json");
        if (how === "deleted") fs.rmSync(bf); else fs.writeFileSync(bf, how === "corrupt" ? "{not json" : "{}");
        const st2 = { list: async () => ({ ok: true, alive: [] }), stillAlive: () => [SURVIVOR], logs: [] };
        const second = rig(root, d, st2);
        expect(second.guard.blocked(folder)).toBe(false); // the file lost it; the union puts it back at the first before()
        const r1 = bare(await second.guard.before(folder, baseOf(d, folder)));
        expect(r1).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
        expect(second.guard.blocked(folder)).toBe(true);
        expect(JSON.parse(fs.readFileSync(bf, "utf8"))[keyOf(folder)]).toMatch(/^leftovers \d{4}-/);
        expect(bare(await second.guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
        expect(st2.logs.join("\n")).toContain("1 folder(s) named in the leftovers record were blocked again");
        expect(st2.listCalls).toBe(0); // the record is intact: the survivor is ended by its exact pair, never listed by time
      } finally { await removeTestDir(d); }
    }
  });

  it("R6: a valid empty record with the folder not blocked: unchanged, the turn runs and nothing is listed", async () => {
    const { d, folder, root } = setup("r6");
    try {
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(path.join(root, "leftovers.json"), JSON.stringify({ since: null, alive: [], folders: [] }));
      const st = { list: async () => { throw new Error("must not be called"); } };
      const { guard } = rig(root, d, st);
      expect((await guard.before(folder, baseOf(d, folder))).ok).toBe(true);
      expect(st.listCalls).toBe(0);
    } finally { await removeTestDir(d); }
  });

  it("R6b: a folder this run cleared from the record is not 'lost': a second folder blocked with it opens with the note and no list", async () => {
    const { d, folder, root } = setup("r6b");
    const other = path.join(d, "proj2"); put(path.join(other, "b.txt"));
    try {
      const st = { list: async () => { throw new Error("must not be called"); }, stillAlive: () => [SURVIVOR] };
      const { guard, settler } = rig(root, d, st);
      await settler.settle(folder, 1000);
      await settler.settle(other, 1100);
      expect(guard.blocked(folder) && guard.blocked(other)).toBe(true);
      st.stillAlive = () => []; // the survivors are gone now
      ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
      ranWithNote(bare(await guard.before(other, baseOf(d, other))));
      expect(st.listCalls).toBe(0);
      expect((await guard.before(other, baseOf(d, other))).ok).toBe(true);
    } finally { await removeTestDir(d); }
  });

  it("R7: an old block value with no time (and a lost record): any listed process keeps the folder blocked; an empty list opens it", async () => {
    for (const value of ["leftovers", "leftovers ", "leftovers not-a-time"]) {
      const { d, folder, root } = setup("r7");
      try {
        fs.mkdirSync(root, { recursive: true });
        fs.writeFileSync(path.join(root, "blocked.json"), JSON.stringify({ [keyOf(folder)]: value }));
        const st = { list: async () => ({ ok: true, alive: [{ pid: 9, created: ticksOf(Date.now() + 3_600_000) }] }) };
        const { guard } = rig(root, d, st);
        expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
        expect(guard.blocked(folder)).toBe(true);
        st.list = async () => ({ ok: true, alive: [] });
        ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
        expect((await guard.before(folder, baseOf(d, folder))).ok).toBe(true);
      } finally { await removeTestDir(d); }
    }
  });

  it("R8: not Windows: the settler names nothing, answers 'none', and no process is listed; a block with another reason is unchanged", async () => {
    const { d, folder, root } = setup("r8");
    try {
      const st = { settlerPlatform: "linux", list: async () => { throw new Error("must not be called"); } };
      const { guard, settler } = rig(root, d, st);
      expect(await settler.retry(folder)).toBe("none");
      expect(settler.pendingFolders()).toEqual({ folders: [], since: null });
      guard.block(folder, "leftovers");
      ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
      guard.block(folder, "time");
      ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
      expect(st.listCalls).toBe(0);
      expect(exists(path.join(root, "leftovers.json"))).toBe(false);
    } finally { await removeTestDir(d); }
  });

  it("R11: the record holds Z; X is blocked for leftovers and not in it: an ask in X answers lost, Z's survivor is not ended by it; an old process keeps X blocked, none opens it", async () => {
    const { d, folder, root } = setup("r11");
    const other = path.join(d, "projz"); put(path.join(other, "z.txt"));
    try {
      const st = { endCalls: 0, list: async () => ({ ok: true, alive: [] }) };
      st.stillAlive = () => { st.endCalls++; return [SURVIVOR]; };
      const { guard, settler } = rig(root, d, st);
      await settler.settle(other, 1000); // Z: blocked, in the record with a survivor
      guard.block(folder, "leftovers"); // X: blocked for leftovers, not in the record
      const at = Date.parse(JSON.parse(fs.readFileSync(path.join(root, "blocked.json"), "utf8"))[keyOf(folder)].split(" ")[1]);
      expect(await settler.retry(folder)).toBe("lost");
      expect(st.endCalls).toBe(0);
      st.list = async () => ({ ok: true, alive: [{ pid: 1, created: ticksOf(at - 5000) }] });
      expect(bare(await guard.before(folder, baseOf(d, folder)))).toEqual({ ok: false, error: CODEX_LEFTOVERS_STILL_MSG });
      expect(guard.blocked(folder)).toBe(true);
      expect(st.endCalls).toBe(0); // Z's survivor was not touched by X's ask
      st.list = async () => ({ ok: true, alive: [{ pid: 2, created: ticksOf(at + 60_000) }] });
      ranWithNote(bare(await guard.before(folder, baseOf(d, folder))));
      expect(st.endCalls).toBe(0);
      expect(settler.pending()).toBe(1); // Z is still in the record
    } finally { await removeTestDir(d); }
  });

  it("R12: the union puts a folder back with the block time now; if the record is then lost, a process created between the record's since and now keeps the block", async () => {
    const { d, folder, root } = setup("r12");
    try {
      const since = Date.now() - 600_000;
      const first = rig(root, d, { list: async () => ({ ok: true, alive: [] }), named: false });
      await first.settler.settle(folder, since); // the list failed: no named survivor, the record keeps `since`
      expect(JSON.parse(fs.readFileSync(path.join(root, "leftovers.json"), "utf8")).since).toBe(since);
      fs.rmSync(path.join(root, "blocked.json")); // blocked.json lost, the record is intact
      const t0 = Date.now();
      const st2 = { list: async () => ({ ok: true, alive: [] }), named: false, logs: [] };
      const second = rig(root, d, st2);
      expect(bare(await second.guard.before(folder, baseOf(d, folder))).error).toBe(CODEX_LEFTOVERS_STILL_MSG); // the intact record: its ending fails
      const reAdded = Date.parse(JSON.parse(fs.readFileSync(path.join(root, "blocked.json"), "utf8"))[keyOf(folder)].split(" ")[1]);
      expect(reAdded).toBeGreaterThanOrEqual(t0 - 1000); // now, not `since`
      fs.rmSync(path.join(root, "leftovers.json")); // and now the record is lost too
      const st3 = { list: async () => ({ ok: true, alive: [{ pid: 3, created: ticksOf(since + 10_000) }] }), logs: [] };
      const third = rig(root, d, st3);
      expect(bare(await third.guard.before(folder, baseOf(d, folder))).error).toBe(CODEX_LEFTOVERS_STILL_MSG); // created after `since`, before the re-add: old
      expect(third.guard.blocked(folder)).toBe(true);
    } finally { await removeTestDir(d); }
  });

  /** A bridge with a state folder; `procList` is injected, so the start it writes is known. */
  const lockRig = (d, extra = {}) => createBridge({ port: 0, claudeBin: FAKE_CLAUDE, codexBin: FAKE_CODEX, allowedOrigins: [APP], workDir: path.join(d, "work" + Math.random().toString(36).slice(2, 6)), home: d, stateDir: path.join(d, "state"), log: () => {}, ...extra });
  const lockOf = (d) => JSON.parse(fs.readFileSync(path.join(d, "state", "bridge.lock"), "utf8"));
  const until = async (f, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await delay(25); } return false; };
  const startOf = (d) => { try { return lockOf(d).start; } catch { return null; } };

  it("L1: a lock with an empty start and a live pid is never stale (also after 60 s); a second bridge refuses and names --state-dir, the lock is left", async () => {
    const d = tmpDir("l1"); let b2;
    try {
      fs.mkdirSync(path.join(d, "state"), { recursive: true, mode: 0o700 });
      const lock = path.join(d, "state", "bridge.lock");
      fs.writeFileSync(lock, JSON.stringify({ pid: process.ppid, start: "" }));
      const old = new Date(Date.now() - 3_600_000); fs.utimesSync(lock, old, old);
      b2 = lockRig(d);
      await expect(b2.start()).rejects.toThrow(/--state-dir/);
      expect(lockOf(d)).toEqual({ pid: process.ppid, start: "" });
    } finally { await b2?.close().catch(() => {}); await removeTestDir(d); }
  });

  it("L2: a lock with a dead pid is stale (empty start, or a start); the bridge takes it, writes its start, and removes its lock on close", async () => {
    for (const start of ["", "x"]) {
      const d = tmpDir("l2"); let b;
      try {
        fs.mkdirSync(path.join(d, "state"), { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(d, "state", "bridge.lock"), JSON.stringify({ pid: 2147483000, start }));
        b = lockRig(d, { procList: async () => [{ pid: process.pid, ppid: 1, start: "S-MINE" }] });
        await b.start();
        expect(lockOf(d).pid).toBe(process.pid);
        expect(await until(() => startOf(d) === "S-MINE")).toBe(true); // the start is written after the port is open, with the list's own format
        await b.close(); b = undefined;
        expect(exists(path.join(d, "state", "bridge.lock"))).toBe(false);
      } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
    }
  });

  it("L3: releaseLock leaves the file when it does not hold this bridge's pid and start (another bridge's lock, or a changed start)", async () => {
    for (const other of [{ pid: 2147483001, start: "THEIRS" }, { pid: process.pid, start: "NOT-MINE" }, { pid: process.pid, start: "" }]) {
      const d = tmpDir("l3"); let b;
      try {
        b = lockRig(d, { procList: async () => [{ pid: process.pid, ppid: 1, start: "S-MINE" }] });
        await b.start();
        expect(await until(() => startOf(d) === "S-MINE")).toBe(true);
        fs.writeFileSync(path.join(d, "state", "bridge.lock"), JSON.stringify(other)); // someone else's lock now
        await b.close(); b = undefined;
        expect(lockOf(d)).toEqual(other);
      } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
    }
  });

  it("L5 (7b-4): a list that answers null twice, then the row: the start is written on the third try, and one line says which", async () => {
    const d = tmpDir("l5"); let b; const lines = []; let calls = 0;
    try {
      b = lockRig(d, { lockStartRetryMs: [30, 30, 30, 30], log: (m) => lines.push(String(m)), procList: async () => (++calls <= 2 ? null : [{ pid: process.pid, ppid: 1, start: "S-LATE" }]) });
      await b.start();
      expect(await until(() => startOf(d) === "S-LATE", 5000)).toBe(true);
      expect(calls).toBe(3);
      expect(lines.some((l) => /start time was written on try 3/.test(l))).toBe(true);
    } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
  });

  it("L6 (7b-4): a list that always answers null: four retries, then the timers stop; nothing is written, one line says so", async () => {
    const d = tmpDir("l6"); let b; const lines = []; let calls = 0;
    try {
      b = lockRig(d, { lockStartRetryMs: [20, 20, 20, 20], log: (m) => lines.push(String(m)), procList: async () => { calls++; return null; } });
      await b.start();
      expect(await until(() => lines.some((l) => /could not be read after 5 tries/.test(l)), 5000)).toBe(true);
      await delay(150);
      expect(calls).toBe(5); // the first try and four retries, no more
      expect(lockOf(d)).toEqual({ pid: process.pid, start: "" });
    } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
  });

  it("L7 (7b-4): releaseLock during a pending retry: the timer is cleared, nothing is written after the release", async () => {
    const d = tmpDir("l7"); let b; let calls = 0;
    try {
      b = lockRig(d, { lockStartRetryMs: [150, 150, 150, 150], procList: async () => { calls++; return [{ pid: process.pid, ppid: 1, start: calls === 1 ? "" : "S-AFTER" }]; } });
      await b.start();
      expect(await until(() => calls >= 1, 3000)).toBe(true);
      await delay(30); // the first answer had no start: a retry is pending
      await b.close(); b = undefined;
      const seen = calls;
      await delay(500);
      expect(calls).toBe(seen);
      expect(exists(path.join(d, "state", "bridge.lock"))).toBe(false);
    } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
  });

  it("L8 (7b-6): on Windows the lock's start comes from a query for the bridge's own pid alone; the full list is not asked; null is retried as in 8a", async () => {
    const d = tmpDir("l8"); let b; let calls = 0;
    try {
      b = lockRig(d, { lockStartRetryMs: [30, 30, 30, 30], ownProcStart: async () => (++calls <= 1 ? null : "S-OWN"), });
      await b.start();
      expect(await until(() => startOf(d) === "S-OWN", 5000)).toBe(true);
      expect(calls).toBe(2);
    } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
  });

  it("L9 (7b-6): ownProcStart asks for this pid only (-Filter with the pid, one array), on Windows only; a bad pid asks nothing; the list and its limit are as before 7b-5", async () => {
    const calls = [];
    const row = '[{"ProcessId":4242,"ParentProcessId":1,"CreationDate":"2026-12-14T10:00:00.0000000Z"}]';
    const run = async (file, args, env) => { calls.push({ file, args, env }); return row; };
    expect(await ownProcStart("win32", { SystemRoot: "C:\\Windows" }, run, 4242)).toBe("2026-12-14T10:00:00.0000000Z");
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(0, 3)).toEqual(["-NoProfile", "-NonInteractive", "-Command"]);
    expect(calls[0].args[3]).toContain("-Filter 'ProcessId=4242'");
    expect(calls[0].args[3]).toContain("ConvertTo-Json -Compress -InputObject @(");
    expect(calls[0].args[3].match(/ProcessId=/g)).toHaveLength(1);
    for (const bad of [NaN, -1, 0, 1.5, 4242.5, Number.MAX_SAFE_INTEGER + 2, "1; calc", "4242 or 1=1"]) {
      calls.length = 0;
      expect(await ownProcStart("win32", {}, run, bad)).toBeNull();
      expect(calls).toHaveLength(0);
    }
    calls.length = 0;
    expect(await ownProcStart("darwin", {}, run, 4242)).toBeNull();
    expect(await ownProcStart("linux", {}, run, 4242)).toBeNull();
    expect(calls).toHaveLength(0);
    expect(await ownProcStart("win32", {}, async () => null, 4242)).toBeNull(); // unreadable: null, so the caller retries
    expect(await ownProcStart("win32", {}, async () => "[]", 4242)).toBeNull(); // no row
    expect(await ownProcStart("win32", {}, async () => row, 7)).toBeNull(); // a row of another pid is never taken
    // the same parser reads a one-item array and a bare object alike
    expect(parseWinProcs(row)).toEqual([{ pid: 4242, ppid: 1, start: "2026-12-14T10:00:00.0000000Z" }]);
    expect(parseWinProcs(row.slice(1, -1))).toEqual([{ pid: 4242, ppid: 1, start: "2026-12-14T10:00:00.0000000Z" }]);
    // listProcs: every list has the 20 s runner limit again and takes no limit argument
    const runs = [];
    await listProcs("win32", { SystemRoot: "C:\\Windows" }, async (...a) => { runs.push(a.length); return "[]"; });
    await listProcs("darwin", {}, async (...a) => { runs.push(a.length); return ""; });
    expect(runs).toEqual([3, 3]);
  });

  it("L10 (7b-6): with a list injected (what macOS and Linux use) the lock's start still comes from the list", async () => {
    const d = tmpDir("l10"); let b;
    try {
      b = lockRig(d, { procList: async () => [{ pid: process.pid, ppid: 1, start: "S-LIST" }] });
      await b.start();
      expect(await until(() => startOf(d) === "S-LIST")).toBe(true);
    } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
  });

  (L4_RUNS ? it : it.skip)("L4 (Windows): after start the lock holds a non-empty start in the same format as the process list (real PowerShell)", async () => {
    const d = tmpDir("l4"); let b;
    try {
      // How fast one direct own-row query is on this runner (the number the next reader needs), asked before the bridge starts.
      const q0 = Date.now();
      const one = await ownProcStart("win32");
      console.log(`L4: one direct ownProcStart call took ${Date.now() - q0} ms (${one ? "answered" : "no answer"})`);
      b = lockRig(d);
      await b.start();
      const t0 = Date.now();
      const ticker = setInterval(() => { if (!startOf(d)) console.log(`L4: still waiting for the start after ${Math.round((Date.now() - t0) / 1000)} s`); }, 60000);
      let appeared;
      try { appeared = await until(() => !!startOf(d), 480000); } finally { clearInterval(ticker); }
      const took = Date.now() - t0;
      if (!appeared) {
        let rows = null; const dtries = [];
        for (let k = 0; k < 3 && rows === null; k++) {
          const t1 = Date.now();
          rows = await listProcs("win32");
          dtries.push(`try ${k + 1}: ${Date.now() - t1} ms ${rows === null ? "null" : `${rows.length} rows`}`);
        }
        let raw = "";
        try { raw = fs.readFileSync(path.join(d, "state", "bridge.lock"), "utf8"); } catch (e) { raw = `unreadable: ${e?.code ?? e}`; }
        const msg = `L4: the start did not appear in ${took} ms; lock=${raw}; listProcs(win32) ${dtries.join("; ")}, held process.pid=${!!rows?.some((r) => r.pid === process.pid)}`;
        console.log(msg);
        throw new Error(msg);
      }
      console.log(`L4: the start appeared after ${took} ms`);
      // The test's own full list may be slow on a loaded runner: up to 3 tries (null = again), each with the normal limit.
      let mine; const tries = [];
      for (let k = 0; k < 3 && mine === undefined; k++) {
        const t2 = Date.now();
        const all = await listProcs("win32");
        tries.push(`try ${k + 1}: ${Date.now() - t2} ms ${all === null ? "null" : `${all.length} rows`}`);
        if (all !== null) mine = all.find((r) => r.pid === process.pid)?.start ?? "";
      }
      console.log(`L4: the full list: ${tries.join("; ")}`);
      if (mine === undefined) throw new Error(`L4: the full process list answered null on all 3 tries (each with the normal 20 s limit): ${tries.join("; ")}`);
      expect(startOf(d)).toBe(mine);
      expect(startOf(d)).not.toBe("");
    } finally { await b?.close().catch(() => {}); await removeTestDir(d); }
  }, 600000); // the wait (480 s) and the three fallback list tries (20 s each) fit inside it

  it("R9a: a folder is keyed by its real name on Windows (injected realpath): the short name of a blocked folder is blocked, and any spelling of the case", async () => {
    const d = tmpDir("r9a");
    try {
      const longName = "C:\\Users\\Some Person\\Project";
      const real8 = (p) => p.replace(/^c:\\users\\somepe~1/i, "C:\\Users\\Some Person");
      const g = createCodexFolderGuard({ platform: "win32", quarantineRoot: path.join(d, "q"), log: () => {}, profileFor: () => ({ refused: "never used" }), realpath: real8 });
      g.block(longName, "leftovers");
      expect(g.blocked("C:\\Users\\SOMEPE~1\\Project")).toBe(true);
      expect(g.blocked("c:\\users\\some person\\project")).toBe(true);
      expect(g.blocked("C:\\Users\\Other\\Project")).toBe(false);
      // a path that cannot be resolved keeps its own spelling
      const g2 = createCodexFolderGuard({ platform: "win32", quarantineRoot: path.join(d, "q2"), log: () => {}, profileFor: () => ({ refused: "never used" }), realpath: () => { throw new Error("ENOENT"); } });
      g2.block("C:\\Gone", "leftovers");
      expect(g2.blocked("c:\\gone")).toBe(true);
    } finally { await removeTestDir(d); }
  });

  (WIN ? it : it.skip)("R9 (Windows): the 8.3 short name of a blocked folder is blocked (real realpath); resolveThroughLinks alone does not turn it into the long name", async () => {
    const { execFileSync } = await import("node:child_process");
    const d = tmpDir("r9");
    try {
      const longDir = path.join(d, "A Long Folder Name For Short Names");
      fs.mkdirSync(longDir, { recursive: true });
      let short = "";
      try { short = String(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${longDir}').ShortPath`], { encoding: "utf8" })).trim(); } catch (e) { console.log(`R9: the short name could not be made (${String(e?.message ?? e).slice(0, 100)})`); short = ""; }
      if (!short || short.toLowerCase() === longDir.toLowerCase()) { console.log(`R9: no 8.3 short name on this volume (${path.parse(longDir).root}) [short=${JSON.stringify(short)}]; skipped`); return; }
      console.log(`R9: resolveThroughLinks(short) === resolveThroughLinks(long): ${resolveThroughLinks(short) === resolveThroughLinks(longDir)}`);
      const rp = (p) => { try { return fs.realpathSync.native(p); } catch (e) { return `ERR ${e?.code}`; } };
      console.log(`R9: short=${short}; realpath.native(short) === long: ${rp(short).toLowerCase() === longDir.toLowerCase()}`);
      const g = createCodexFolderGuard({ platform: "win32", quarantineRoot: path.join(d, "q"), log: () => {}, profileFor: () => ({ refused: "never used" }) });
      g.block(resolveThroughLinks(longDir), "leftovers");
      expect(g.blocked(resolveThroughLinks(short))).toBe(true);
    } finally { await removeTestDir(d); }
  });
});
