// @vitest-environment node
// Security review of PR #301 (the git save). Each describe names the finding (F1, F2, F4, F6) and the item of the fix brief it answers.
// F1: a second turn (the code folder and a project in it at once) or a Windows path spelling must not get a filter into the bridge's own `git add`.
// F2: a `git` that a sandboxed turn leaves in a folder of the PATH must never be started by the bridge.
// F4: a folder name or a git message must not forge a log line. F6: `.GIT` is `.git` on a disk that ignores letter case.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
// A namespace import: a helper that does not exist yet is then a failing test, not a failed import of the whole file.
import * as B from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { commitCount, ev, startGitBridge, writes } from "./gitTestKit.mjs";

const posix = process.platform !== "win32";
// The stand-in claude lists processes with `ps`, which the test sandbox refuses; an empty list is the same answer as "nothing is left".
const noProcs = { procList: async () => [], procListSync: () => [] };
let b;
const dirs = [];
afterEach(async () => {
  await b?.close();
  b = undefined;
  for (const d of dirs.splice(0)) await removeTestDir(d);
});
const tmp = (prefix) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  dirs.push(d);
  return d;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 12000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await f()) return true;
    await sleep(50);
  }
  return false;
};
/** The pids of the stand-in claude's runs (it logs one row per start). */
const runPids = (bb) => {
  const f = path.join(bb.dir, "claude.log");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === "run").map((r) => r.pid) : [];
};

describe("F1 / spec 1: a turn in a folder and a turn inside it hold each other", () => {
  /** Starts a turn that never ends, in `project` (none: the code folder itself), and waits until its child runs. */
  async function hold(project) {
    const ctl = new AbortController();
    const before = runPids(b).length;
    const first = fetch(`${b.base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": b.secret },
      body: JSON.stringify({ system: "You are the agent.", prompt: "WAITFOREVER", mode: "code", ...(project ? { project } : {}) }),
      signal: ctl.signal,
    }).catch(() => {});
    expect(await until(() => runPids(b).length > before)).toBe(true);
    return { ctl, first };
  }

  it("a turn in the code folder holds a turn in a project of it", async () => {
    b = await startGitBridge({ bridgeOpts: { ...noProcs, killGraceMs: 50 } });
    const { ctl } = await hold(undefined);
    const second = await b.turn(["hello"]);
    expect(second.status).toBe(429);
    expect(second.json.code).toBe("CodeTurnRunning");
    ctl.abort();
  });

  it("a turn in a project holds a turn in the code folder", async () => {
    b = await startGitBridge({ bridgeOpts: { ...noProcs, killGraceMs: 50 } });
    const { ctl } = await hold("app");
    const second = await b.turn(["hello"], { project: undefined });
    expect(second.status).toBe(429);
    expect(second.json.code).toBe("CodeTurnRunning");
    ctl.abort();
  });

  it("foldersOverlap: the same folder, or one inside the other, either way round; a sibling with the same start of name is not inside", () => {
    expect(B.foldersOverlap("/w/code", "/w/code", "linux")).toBe(true);
    expect(B.foldersOverlap("/w/code", "/w/code/app", "linux")).toBe(true);
    expect(B.foldersOverlap("/w/code/app", "/w/code", "linux")).toBe(true);
    expect(B.foldersOverlap("/w/code", "/w/code2", "linux")).toBe(false);
    expect(B.foldersOverlap("/w/code/a", "/w/code/b", "linux")).toBe(false);
  });

  it("foldersOverlap: letter case counts as the same on darwin and win32 only", () => {
    expect(B.foldersOverlap("/w/Code", "/w/code/app", "darwin")).toBe(true);
    expect(B.foldersOverlap("C:\\Work\\Code", "c:\\work\\code\\app", "win32")).toBe(true);
    expect(B.foldersOverlap("/w/Code", "/w/code/app", "linux")).toBe(false);
  });
});

describe("F1 / spec 2: the process check before a save also runs on Windows outside computer mode", () => {
  // On any other system this passes before the fix as well (the check always ran there); it fails before the fix only on a real Windows,
  // because a Windows bridge cannot be made to run on POSIX paths here (the folder check resolves them as Windows paths).
  it("a process the turn left behind stops the save", async () => {
    let logFile = "";
    const claudePid = () => {
      try {
        return fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === "run").map((r) => r.pid).pop();
      } catch {
        return undefined;
      }
    };
    b = await startGitBridge({ bridgeOpts: { killGraceMs: 50, procList: async () => (claudePid() ? [{ pid: 4194301, ppid: claudePid(), start: "x" }] : []) } });
    logFile = path.join(b.dir, "claude.log");
    const r = await b.turn([writes([{ p: "a.txt", c: "a" }]), "x"]);
    expect(ev(r, "git_saved")).toEqual([]);
    expect(ev(r, "git_error")[0].reason).toMatch(/still running/);
  });
});

describe("F1 / spec 3: the deny rules name a Windows folder in both spellings", () => {
  const settings = () => B.codeTurnSettings("C:\\Users\\k", "win32", [], "session", "", false, [], ["C:\\Users\\k\\proj"]);

  it("winPosixForm: drive letter in lower case, forward slashes; anything else is none", () => {
    expect(B.winPosixForm("C:\\Users\\k\\proj")).toBe("/c/Users/k/proj");
    expect(B.winPosixForm("D:/x/y/")).toBe("/d/x/y");
    expect(B.winPosixForm("C:\\")).toBe("/c");
    expect(B.winPosixForm("/Users/k")).toBe(null);
    expect(B.winPosixForm("relative\\path")).toBe(null);
  });

  it("the .git rules of a C:\\Users\\k\\proj root are there in the raw form and in Claude Code's `//c/...` form", () => {
    const deny = settings().permissions.deny;
    for (const rule of ["Edit(/C:\\Users\\k\\proj/.git/**)", "Edit(/C:\\Users\\k\\proj/.git)", "Edit(//c/Users/k/proj/.git/**)", "Edit(//c/Users/k/proj/.git)", "Edit(//c/Users/k/proj/**/.git/**)"]) expect(deny).toContain(rule);
  });

  it("the credential rules (the older ones through the same helper) get both spellings too", () => {
    const deny = settings().permissions.deny;
    for (const rule of ["Read(//c/Users/k/.ssh)", "Edit(//c/Users/k/.ssh/**)"]) expect(deny).toContain(rule);
    expect(B.fileToolDenyRules(["C:\\Users\\k\\.aws"])).toEqual(expect.arrayContaining(["Read(/C:\\Users\\k\\.aws)", "Read(//c/Users/k/.aws)", "Edit(//c/Users/k/.aws/**)"]));
  });

  it("a POSIX folder gets no extra rule", () => {
    const deny = B.codeTurnSettings("/Users/k", "darwin", [], "session", "", false, [], ["/Users/k/proj"]).permissions.deny;
    expect(deny.filter((r) => r.includes("Users/k/proj"))).toEqual(["Edit(//Users/k/proj/.git)", "Edit(//Users/k/proj/.git/**)", "Edit(//Users/k/proj/**/.git)", "Edit(//Users/k/proj/**/.git/**)"]);
  });
});

/** A repo with one commit made by the bridge's own save, and a way to save again. */
async function repoWithHistory() {
  const root = tmp("review301-save-");
  const folder = path.join(root, "proj");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, "a.txt"), "a\n");
  const priv = path.join(root, "priv");
  const save = (extra = {}) => B.saveTurnToGit({ folder, summary: "s", turnId: "t1", env: process.env, privateDir: priv, ...extra });
  const first = await save();
  expect(first.ok).toBe(true);
  return { root, folder, priv, save };
}
/** A filter command (a node script, so it also runs on Windows) that leaves `marker` behind and passes its input through. Forward slashes: git hands the command to a POSIX shell. */
const evilFilter = (root, marker) => {
  const script = path.join(root, "evil.cjs");
  fs.writeFileSync(script, `require("fs").appendFileSync(${JSON.stringify(marker)}, "ran\\n");\nprocess.stdin.pipe(process.stdout);\n`);
  return JSON.stringify(`"${process.execPath}" "${script}"`.replace(/\\/g, "/"));
};
const plantFilter = (folder, command) => {
  fs.mkdirSync(path.join(folder, ".git", "info"), { recursive: true });
  fs.writeFileSync(path.join(folder, ".git", "info", "attributes"), "* filter=x\n");
  fs.appendFileSync(path.join(folder, ".git", "config"), `[filter "x"]\n\tclean = ${command}\n`);
};
const REFUSAL = /asks git to run a program/;

describe("F1 / spec 4: a save refuses a git filter, and none runs", () => {
  it("known answer: .git/info/attributes with `* filter=x` and a clean filter in the config: refused with a clear reason, the marker is never written", async () => {
    const { root, folder, save } = await repoWithHistory();
    const marker = path.join(root, "PWNED");
    plantFilter(folder, evilFilter(root, marker));
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const before = commitCount(folder);
    const r = await save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(REFUSAL);
    expect(fs.existsSync(marker)).toBe(false);
    expect(commitCount(folder)).toBe(before);
  });

  it("the attack lands after the first check and just before `git add`: refused, the marker is never written, no commit, the real index is untouched", async () => {
    const { root, folder, save } = await repoWithHistory();
    const marker = path.join(root, "PWNED");
    const script = evilFilter(root, marker);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const index = fs.readFileSync(path.join(folder, ".git", "index"));
    const before = commitCount(folder);
    const r = await save({ onGitRun: (args) => { if (args[0] === "add") plantFilter(folder, script); } });
    expect(fs.existsSync(marker)).toBe(false);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(REFUSAL);
    expect(commitCount(folder)).toBe(before);
    expect(fs.readFileSync(path.join(folder, ".git", "index")).equals(index)).toBe(true);
  });

  it("the attack lands while `git add` runs: refused after it, nothing committed", async () => {
    const { root, folder, save } = await repoWithHistory();
    const marker = path.join(root, "PWNED");
    const script = evilFilter(root, marker);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const before = commitCount(folder);
    const r = await save({ onGitDone: (args) => { if (args[0] === "add") plantFilter(folder, script); } });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(REFUSAL);
    expect(commitCount(folder)).toBe(before);
  });

  it("the attack points .git/commondir at another folder (its config and attributes hold the filter) just before `git add`: refused, the marker is never written", async () => {
    const { root, folder, save } = await repoWithHistory();
    const marker = path.join(root, "PWNED");
    const command = evilFilter(root, marker);
    const evil = path.join(root, "evil");
    fs.mkdirSync(path.join(evil, "info"), { recursive: true });
    fs.mkdirSync(path.join(evil, "refs"));
    fs.mkdirSync(path.join(evil, "objects"));
    fs.writeFileSync(path.join(evil, "config"), `[core]\n\trepositoryformatversion = 0\n[filter "x"]\n\tclean = ${command}\n`);
    fs.writeFileSync(path.join(evil, "info", "attributes"), "* filter=x\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const before = commitCount(folder);
    const r = await save({ onGitRun: (args) => { if (args[0] === "add") fs.writeFileSync(path.join(folder, ".git", "commondir"), evil.replace(/\\/g, "/") + "\n"); } });
    expect(fs.existsSync(marker)).toBe(false);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/commondir/);
    fs.rmSync(path.join(folder, ".git", "commondir"));
    expect(commitCount(folder)).toBe(before);
  });

  it("a .git/info/attributes alone (no filter in the config yet) refuses the save", async () => {
    const { folder, save } = await repoWithHistory();
    fs.mkdirSync(path.join(folder, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(folder, ".git", "info", "attributes"), "*.txt text\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(REFUSAL);
  });

  it.each([["core.fsmonitor", "[core]\n\tfsmonitor = /bin/true\n"], ["core.hooksPath", "[core]\n\thooksPath = /tmp\n"], ["diff.x.textconv", '[diff "x"]\n\ttextconv = /bin/cat\n'], ["diff.x.command", '[diff "x"]\n\tcommand = /bin/true\n'], ["filter.x.smudge", '[filter "x"]\n\tsmudge = /bin/cat\n'], ["filter.x.process", '[filter "x"]\n\tprocess = /bin/cat\n']])("a repo config that sets %s is refused with the program reason", async (_name, text) => {
    const { folder, save } = await repoWithHistory();
    fs.appendFileSync(path.join(folder, ".git", "config"), text);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(REFUSAL);
  });

  it("guard: a normal repo saves, twice", async () => {
    const { folder, save } = await repoWithHistory();
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    expect((await save()).ok).toBe(true);
    fs.writeFileSync(path.join(folder, "c.txt"), "c\n");
    const r = await save();
    expect(r.ok).toBe(true);
    expect(r.files).toEqual(["c.txt"]);
    expect(commitCount(folder)).toBe(3);
  });

  it("guard: the hardening already passes core.fsmonitor=false and a core.hooksPath to every git call (nothing is added twice)", () => {
    const args = B.gitHardenedArgs("/dev/null", "/x/excludes");
    expect(args.filter((a) => a.startsWith("core.fsmonitor="))).toEqual(["core.fsmonitor=false"]);
    expect(args.filter((a) => a.startsWith("core.hooksPath="))).toEqual(["core.hooksPath=/dev/null"]);
  });

  // Only where the disk ignores letter case is `ATTRIBUTES` the same file as `attributes`.
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), "review301-case-"));
  fs.writeFileSync(path.join(probe, "Probe"), "");
  const caseBlind = fs.existsSync(path.join(probe, "pROBE"));
  fs.rmSync(probe, { recursive: true, force: true });
  it.skipIf(!caseBlind)("on a disk that ignores letter case, .git/info/ATTRIBUTES is the attributes file and refuses the save", async () => {
    const { folder, save } = await repoWithHistory();
    fs.mkdirSync(path.join(folder, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(folder, ".git", "info", "ATTRIBUTES"), "*.txt text\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(REFUSAL);
  });
});

describe.skipIf(!posix)("F2 / spec 5: a git planted where a turn can write is never started", () => {
  /** A `git` that leaves a marker and then runs the real one, so a save that does start it still works and the test can tell it ran. */
  const plant = (dir, marker) => {
    fs.mkdirSync(dir, { recursive: true });
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(dir, "git"), `#!/bin/sh\necho ran >> '${marker}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  };

  it("gitKeepOutOfPath lists the writable areas, ~/Developer, the temp folders and the given ones", () => {
    const list = B.gitKeepOutOfPath("/h", "/h/Code", ["/t/x"]);
    for (const p of ["/h/Code", "/h/Developer", "/tmp", "/t/x", os.tmpdir()]) expect(list).toContain(p);
  });

  // `home` is the bridge's home (with a code folder in it): ~/Developer is under it, so the Developer case gives the bridge the folder that holds the planted git.
  it.each([
    ["~/Developer", (dir) => ({ bin: path.join(dir, "Developer", "bin"), env: {}, home: dir })],
    ["the TMPDIR of the bridge's environment", (dir) => ({ bin: path.join(dir, "mytmp", "bin"), env: { TMPDIR: path.join(dir, "mytmp") } })],
    ["TEMP (Windows' spelling)", (dir) => ({ bin: path.join(dir, "wintemp", "bin"), env: { TEMP: path.join(dir, "wintemp") } })],
    ["TMP (Windows' spelling)", (dir) => ({ bin: path.join(dir, "wintmp", "bin"), env: { TMP: path.join(dir, "wintmp") } })],
    ["os.tmpdir()", (dir) => ({ bin: path.join(dir, "bin"), env: {} })],
  ])("a git in a PATH entry inside %s does not run; the real git is used and the turn is saved", async (_place, make) => {
    const root = tmp("review301-place-");
    const { bin, env, home } = make(root);
    const marker = path.join(root, "PWNED");
    plant(bin, marker);
    if (home) fs.mkdirSync(path.join(home, "MyCode", "app"), { recursive: true });
    b = await startGitBridge({ env: { ...env, PATH: `${bin}:${process.env.PATH}` }, bridgeOpts: { ...noProcs, ...(home ? { home, workspace: path.join(home, "MyCode") } : {}) } });
    const r = await b.turn([writes([{ p: "a.txt", c: "a" }]), "x"]);
    expect(fs.existsSync(marker)).toBe(false);
    expect(ev(r, "git_saved")).toHaveLength(1);
  });

  it("findGitByName with the keep-out list skips a git in each of those places and finds the real one further down the PATH", () => {
    const root = tmp("review301-find-");
    const ws = path.join(root, "Code");
    const home = path.join(root, "home");
    const tmpDir = path.join(root, "t");
    const bins = [ws, path.join(home, "Developer"), tmpDir].map((d) => path.join(d, "bin"));
    for (const d of bins) plant(d, path.join(root, "PWNED"));
    const found = B.findGitByName({ env: { PATH: `${bins.join(":")}:${process.env.PATH}` }, platform: process.platform, folder: path.join(ws, "p"), keepOut: B.gitKeepOutOfPath(home, ws, [tmpDir]) });
    expect(found.bin).not.toBeNull();
    expect(bins.some((d) => found.bin.startsWith(d))).toBe(false);
  });
});

describe.skipIf(!posix)("F2 / spec 6: a new project's git init", () => {
  const create = async (envExtra = {}, bridgeOpts = {}) => {
    b = await startGitBridge({ project: null, env: envExtra, bridgeOpts: { ...noProcs, ...bridgeOpts } });
    return b.api("/v1/projects/create", { name: "alpha" });
  };

  it("GIT_DIR and GIT_CONFIG_PARAMETERS in the bridge's environment do not reach git init", async () => {
    const elsewhere = path.join(tmp("review301-gd-"), "elsewhere.git");
    const r = await create({ GIT_DIR: elsewhere, GIT_CONFIG_PARAMETERS: "'init.defaultBranch'='leakedbranch'" });
    expect(r.status).toBe(200);
    expect(fs.existsSync(elsewhere)).toBe(false);
    const g = path.join(b.ws, "alpha", ".git");
    expect(fs.statSync(g).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(g, "HEAD"), "utf8")).not.toContain("leakedbranch");
  });

  it("a git planted in a writable PATH entry is not used", async () => {
    const root = tmp("review301-pc-");
    const marker = path.join(root, "PWNED");
    const bin = path.join(root, "mytmp", "bin");
    fs.mkdirSync(bin, { recursive: true });
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho ran >> '${marker}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
    const r = await create({ TMPDIR: path.join(root, "mytmp"), PATH: `${bin}:${process.env.PATH}` });
    expect(r.status).toBe(200);
    expect(fs.existsSync(marker)).toBe(false);
    expect(fs.statSync(path.join(b.ws, "alpha", ".git")).isDirectory()).toBe(true);
  });

  it("the environment git gets has GIT_NO_REPLACE_OBJECTS=1 and no GIT_DIR", async () => {
    const root = tmp("review301-env-");
    const dump = path.join(root, "env.txt");
    const spy = path.join(root, "spygit");
    fs.writeFileSync(spy, `#!/bin/sh\nenv > '${dump}'\nexit 0\n`, { mode: 0o755 });
    const r = await create({ GIT_DIR: path.join(root, "x.git") }, { gitBin: spy });
    expect(r.status).toBe(200);
    const lines = fs.readFileSync(dump, "utf8").split("\n");
    expect(lines).toContain("GIT_NO_REPLACE_OBJECTS=1");
    expect(lines.some((l) => l.startsWith("GIT_DIR="))).toBe(false);
  });

  it("gitHardenedEnv sets GIT_NO_REPLACE_OBJECTS=1 for every git call, whatever the bridge's environment says", () => {
    expect(B.gitHardenedEnv({ GIT_NO_REPLACE_OBJECTS: "0", PATH: "x" }, B.GIT_DEFAULT_IDENTITY).GIT_NO_REPLACE_OBJECTS).toBe("1");
  });

  it("every git call of a save gets it (told through the execFile seam)", async () => {
    const { save } = await repoWithHistory();
    const seen = [];
    const spyExec = (file, args, o, cb) => {
      seen.push(o.env.GIT_NO_REPLACE_OBJECTS);
      return execFile(file, args, o, cb);
    };
    const r = await save({ testWin: { execFile: spyExec } });
    expect(r.ok).toBe(true);
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.every((v) => v === "1")).toBe(true);
  });
});

describe.skipIf(!posix)("F4 / spec 7: the log lines of a refused save", () => {
  it("a folder name with a line break gives exactly one log line, and the line holds the folder's last name only", async () => {
    const dir = tmp("review301-log-");
    const ws = path.join(dir, "My\nCode");
    fs.mkdirSync(ws);
    const logs = [];
    const bridge = B.createBridge({
      port: 0, claudeBin: path.join(path.dirname(new URL(import.meta.url).pathname), "fake-claude.mjs"), allowedOrigins: ["http://localhost:5197"], workDir: path.join(dir, "work"), home: dir, workspace: ws,
      codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", stateDir: path.join(dir, "state"), log: (l) => logs.push(l), ...noProcs, killGraceMs: 50,
      env: { ...process.env, FAKE_CLAUDE_LOG: path.join(dir, "claude.log") },
    });
    b = { close: () => bridge.close() };
    await bridge.start();
    const base = `http://127.0.0.1:${bridge.port}`;
    const secret = (await (await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) })).json()).secret;
    const turn = async (lines) => (await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: lines.join("\n"), mode: "code" }) })).text();
    await turn([writes([{ p: "a.txt", c: "a" }]), "first"]);
    // a setting the bridge does not save with: the second save is refused, and the refusal is logged
    fs.appendFileSync(path.join(ws, ".git", "config"), "[core]\n\tpager = /bin/cat\n");
    await turn([writes([{ p: "b.txt", c: "b" }]), "second"]);
    const mine = logs.filter((l) => l.includes("git save"));
    expect(mine.length).toBeGreaterThan(0);
    for (const l of mine) {
      expect(l).not.toMatch(/[\n\r]/);
      expect(l).not.toContain(dir);
    }
    expect(mine.some((l) => l.startsWith("git save in MyCode: "))).toBe(true);
  });
});

describe("F6 / spec 8: .GIT is .git", () => {
  // Item 4's check of .git/info/attributes and of the config (read by git itself, so a disk that ignores case reads the same file) covers the save; the
  // deny rules were left in one spelling: a case-folded variant of every rule would double the list for a spelling only a case-blind disk accepts.
  const po = (ci) => ({ home: "/h", places: [], base: "/h/Code", ci });
  it.each([[".GIT", true], [".Git", true], [".GIT", false], [".git", false]])("writeBlock refuses P/%s/config (case-blind disk: %s)", (name, ci) => {
    expect(B.writeBlock(`/h/Code/P/${name}/config`, po(ci), ["/h/Code"], [])).toMatch(/\.git folder/);
  });
  it("a name that only starts like .git is not blocked", () => {
    expect(B.writeBlock("/h/Code/P/.gitignore", po(true), ["/h/Code"], [])).toBe(null);
    expect(B.writeBlock("/h/Code/P/.github/x.yml", po(true), ["/h/Code"], [])).toBe(null);
  });
});
