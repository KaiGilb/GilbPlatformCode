// @vitest-environment node
// Security review of PR #301 (the git save). Each describe names the finding (F1, F2, F4, F6) and the item of the fix brief it answers.
// F1: a second turn (the code folder and a project in it at once) or a Windows path spelling must not get a filter into the bridge's own `git add`.
// F2: a `git` that a sandboxed turn leaves in a folder of the PATH must never be started by the bridge.
// F4: a folder name or a git message must not forge a log line. F6: `.GIT` is `.git` on a disk that ignores letter case.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { readJsonLines } from "./testJsonLines.mjs";
// A namespace import: a helper that does not exist yet is then a failing test, not a failed import of the whole file.
import * as B from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { commitCount, ev, plainGit, startGitBridge, writes } from "./gitTestKit.mjs";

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
  return readJsonLines(f).filter((r) => r.event === "run").map((r) => r.pid);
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

describe("F1 / spec 2: a process the turn left behind stops the save", () => {
  // What this proves: while a process of the turn is still running, the save is refused. The bridge checks only THIS turn's own processes; what stops a second writer in
  // the same .git is the busy guard (spec 1 and open 1 below) and the private git dir of `add` (open 2 below). On Windows outside computer mode the check is skipped on purpose
  // (files-only: the turn starts no process), which a POSIX run cannot reach (a Windows bridge cannot be made to run on POSIX paths here).
  // POSIX only: on Windows (files-only, the turn starts no process) the check is skipped on purpose, so a save there is not refused (it is the one the CI saw). No Windows counterpart exists: a Windows bridge cannot be made to run on POSIX paths here.
  it.skipIf(!posix)("a process the turn left behind stops the save (POSIX)", async () => {
    let logFile = "";
    const claudePid = () => {
      try {
        return readJsonLines(logFile, { mustExist: true }).filter((r) => r.event === "run").map((r) => r.pid).pop();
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

  it("the .git rules of a C:\\Users\\k\\proj root are there in Claude Code's `//c/...` form only (it normalises a Windows path to that form before it matches, so a backslash rule never matches)", () => {
    const deny = settings().permissions.deny;
    // Two slashes start an absolute path in a Claude Code rule (code.claude.com/docs/en/permissions); a single one is relative to the settings source.
    for (const rule of ["Edit(//c/Users/k/proj/.git/**)", "Edit(//c/Users/k/proj/.git)", "Edit(//c/Users/k/proj/**/.git/**)"]) expect(deny).toContain(rule);
  });

  it("F4: the .git rules of a C:\\Users\\k\\proj root are there for the drive letter in both cases and for .git in any letter case (a character class)", () => {
    const deny = settings().permissions.deny;
    for (const root of ["//c/Users/k/proj", "//C/Users/k/proj"]) {
      for (const name of [".git", ".[gG][iI][tT]"]) {
        for (const rule of [`Edit(${root}/${name})`, `Edit(${root}/${name}/**)`, `Edit(${root}/**/${name})`, `Edit(${root}/**/${name}/**)`]) expect(deny).toContain(rule);
      }
    }
  });

  it("F4: git's own ignore rules (the syntax Claude Code's patterns use) take `.[gG][iI][tT]` for .git, .GIT and .Git", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "review301-glob-"));
    dirs.push(repo);
    plainGit(repo, ["init", "-q"]);
    fs.writeFileSync(path.join(repo, ".gitignore"), "**/.[gG][iI][tT]/**\n");
    for (const name of [".git", ".GIT", ".Git"]) expect(plainGit(repo, ["check-ignore", "--no-index", `p/${name}/config`]).trim()).toBe(`p/${name}/config`);
  });

  it("no rule of a code turn names an absolute path with a single leading slash (any platform)", () => {
    const rules = [
      ...settings().permissions.deny,
      ...B.codeTurnSettings("/Users/k", "darwin", ["/Users/k/Extra"], "session", "", false, [], ["/Users/k/proj"]).permissions.deny,
      ...B.codeTurnSettings("C:\\Users\\k", "win32", ["D:\\Secrets"], "session", "", false, [], ["C:\\Users\\k\\proj", "d:\\work"]).permissions.deny,
      ...B.computerSandboxSettings("/Users/k", "/Users/k/Code", ["/Users/k/Secret"]).permissions.deny,
      ...B.computerSandboxSettings("C:\\Users\\k", "C:\\Users\\k\\Code", ["C:\\Users\\k\\Secret"], [], [], "", "win32").permissions.deny,
    ].filter((r) => /^(Read|Edit)\(/.test(r));
    expect(rules.length).toBeGreaterThan(20);
    // `/x` (one slash, then a name) is relative to the settings source; the paths here are all absolute (a drive path, or one that starts with the root).
    for (const r of rules) expect(r, r).not.toMatch(/^(Read|Edit)\(\/(?!\/|\*)/);
  });

  it("the credential rules (the older ones through the same helper) get both spellings too", () => {
    const deny = settings().permissions.deny;
    for (const rule of ["Read(//c/Users/k/.ssh)", "Edit(//c/Users/k/.ssh/**)"]) expect(deny).toContain(rule);
    expect(B.fileToolDenyRules(["C:\\Users\\k\\.aws"], "win32")).toEqual(expect.arrayContaining(["Read(//c/Users/k/.aws)", "Edit(//c/Users/k/.aws/**)"]));
    expect(B.fileToolDenyRules(["C:\\Users\\k\\.aws"], "win32")).not.toContain("Read(//C:\\Users\\k\\.aws)");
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
const REAL_GIT = posix ? execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim() : "git";
/**
 * A git of the test's own (opts.gitBin), then the real one. It writes a line when an `add --all` starts and when it ends (with the work tree the call was given, in an
 * environment variable or on its command line), and:
 * - hold: the FIRST `add --all` waits until the gate file exists (a save held open at its `git add`);
 * - plant: a config text and an info/attributes text are written into `gitDir` right before the real git starts, which is after the bridge started it and before it reads its config.
 */
function wrapGit(root, { hold = false, plant } = {}) {
  const log = path.join(root, "adds.log");
  const gate = path.join(root, "gate");
  const heldFlag = path.join(root, "held");
  const bin = path.join(root, "wrapped-git");
  const snippet = path.join(root, "plant-config.txt");
  const attrs = path.join(root, "plant-attributes.txt");
  if (plant) {
    fs.writeFileSync(snippet, plant.config);
    fs.writeFileSync(attrs, plant.attributes);
  }
  fs.writeFileSync(
    bin,
    [
      "#!/bin/sh",
      'case " $* " in *" add --all "*) is_add=1;; esac',
      `if [ -n "$is_add" ]; then`,
      `  echo "start $GIT_WORK_TREE $*" >> '${log}'`,
      hold ? `  if mkdir '${heldFlag}' 2>/dev/null; then while [ ! -e '${gate}' ]; do sleep 0.05; done; fi` : "",
      plant ? `  cat '${snippet}' >> '${plant.gitDir}/config'; mkdir -p '${plant.gitDir}/info'; cat '${attrs}' > '${plant.gitDir}/info/attributes'` : "",
      "fi",
      `'${REAL_GIT}' "$@"; code=$?`,
      `[ -n "$is_add" ] && echo "end $GIT_WORK_TREE $*" >> '${log}'`,
      "exit $code",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []);
  return {
    bin,
    gate,
    release: () => fs.writeFileSync(gate, ""),
    lines,
    starts: () => lines().filter((l) => l.startsWith("start ")),
    ends: () => lines().filter((l) => l.startsWith("end ")),
    /** The most `add --all` calls that were running at one moment. */
    maxOpen: () => {
      let open = 0;
      let max = 0;
      for (const l of lines()) {
        open += l.startsWith("start ") ? 1 : -1;
        max = Math.max(max, open);
      }
      return max;
    },
  };
}

// POSIX only: the save is held open by a `#!/bin/sh` git (wrapGit), which Windows cannot start.
describe.skipIf(!posix)("open 1 of F1: the busy guard is held until the turn's save has finished", () => {
  const post = (project, prompt, signal) =>
    fetch(`${b.base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": b.secret },
      body: JSON.stringify({ system: "You are the agent.", prompt, mode: "code", ...(project ? { project } : {}) }),
      ...(signal ? { signal } : {}),
    });
  /** The status a new turn gets (a started one is cancelled at once: only the answer to "may it start" is wanted). */
  const probe = async (project) => {
    const c = new AbortController();
    try {
      return (await post(project, "hello", c.signal)).status;
    } finally {
      c.abort();
    }
  };
  /** A turn in `project` (none: the code folder) that has written a file and stays running; its page then goes away. Resolves once the page is gone. */
  const leave = async (project, file) => {
    const page = new AbortController();
    void post(project, [writes([{ p: file, c: "x" }]), "HOLDAFTER"].join("\n"), page.signal).catch(() => {});
    expect(await until(() => fs.existsSync(path.join(project ? b.projPath : b.ws, file)))).toBe(true);
    page.abort();
  };

  it("a non-live turn whose page left: its folder and a project inside it stay busy (429) while its save is held, and are free after", async () => {
    const root = tmp("review301-hold-");
    const w = wrapGit(root, { hold: true });
    b = await startGitBridge({ bridgeOpts: { ...noProcs, killGraceMs: 50, gitBin: w.bin } });
    try {
      await leave(undefined, "a.txt");
      expect(await until(() => w.starts().length === 1)).toBe(true); // the save is held at its `git add`
      expect(await probe(undefined)).toBe(429);
      expect(await probe("app")).toBe(429);
    } finally {
      w.release();
    }
    // A turn that is let in is a real one (not cancelled): a cancelled one would hold the guard itself until its own save has finished.
    let last = 0;
    expect(await until(async () => (last = (await b.turn(["done"], { project: undefined })).status) !== 429)).toBe(true);
    expect(last).toBe(200);
  });

  it("while the save of a turn whose page left is held, a new code folder (the routes that change the folder) is refused too, and is allowed after", async () => {
    const root = tmp("review301-newfolder-");
    const w = wrapGit(root, { hold: true });
    b = await startGitBridge({ bridgeOpts: { ...noProcs, killGraceMs: 50, gitBin: w.bin } });
    try {
      await leave(undefined, "a.txt");
      expect(await until(() => w.starts().length === 1)).toBe(true);
      expect((await b.api("/v1/workspace/create", { name: "Other" })).status).toBe(409);
      expect(fs.existsSync(path.join(b.dir, "Other"))).toBe(false);
    } finally {
      w.release();
    }
    let last = 0;
    expect(await until(async () => (last = (await b.api("/v1/workspace/create", { name: "Other" })).status) !== 409)).toBe(true);
    expect(last).toBe(200);
  });

  it("a save in a project and a save in the code folder are never running at the same time", async () => {
    const root = tmp("review301-order-");
    const w = wrapGit(root, { hold: true });
    b = await startGitBridge({ bridgeOpts: { ...noProcs, killGraceMs: 50, gitBin: w.bin } });
    try {
      await leave("app", "a.txt");
      expect(await until(() => w.starts().length === 1)).toBe(true);
      // A turn in the code folder that writes its own file: where the first save no longer holds the guard it saves at once, while the first save is held.
      const second = await post(undefined, writes([{ p: "b.txt", c: "b" }]));
      await second.text();
    } finally {
      w.release();
    }
    expect(await until(() => w.ends().length >= 1 && w.starts().length === w.ends().length)).toBe(true);
    expect(w.maxOpen()).toBe(1);
  });
});

describe("F1 / spec 4: a save refuses a git filter, and none runs", () => {
  it("known answer: a clean filter in the config (and `* filter=x` in .git/info/attributes): refused with a clear reason, the marker is never written", async () => {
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

  // What `git add` reads is decided by the git that is started: a config and an attributes file written after the bridge looked at them, and before git reads them, are read by it.
  // Each test below plants in that window and checks the marker file (outside the repo) is absent. Whether the save then succeeds or the second wall (the check after `add`) refuses it is not the point.
  const filterConfig = (command) => `[filter "x"]\n\tclean = ${command}\n`;

  it("(a) a filter in .git/config and `* filter=x` in the work tree's .gitattributes, planted right before the `add` is started: the marker is never written", async () => {
    // Passes before the fix too: `--attr-source` with an empty tree already ignores a .gitattributes of the work tree. Kept as the guard for that, with (a2) and (b) as the real holes.
    const { root, folder, save } = await repoWithHistory();
    const marker = path.join(root, "PWNED");
    const command = evilFilter(root, marker);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const spy = (file, args, o, cb) => {
      if (args.includes("add")) {
        fs.appendFileSync(path.join(folder, ".git", "config"), filterConfig(command));
        fs.writeFileSync(path.join(folder, ".gitattributes"), "* filter=x\n");
      }
      return execFile(file, args, o, cb);
    };
    await save({ testWin: { execFile: spy } });
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("(a2) a filter in .git/config and `* filter=x` in .git/info/attributes, planted right before the `add` is started: the marker is never written", async () => {
    const { root, folder, save } = await repoWithHistory();
    const marker = path.join(root, "PWNED");
    const command = evilFilter(root, marker);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const spy = (file, args, o, cb) => {
      if (args.includes("add")) plantFilter(folder, command);
      return execFile(file, args, o, cb);
    };
    await save({ testWin: { execFile: spy } });
    expect(fs.existsSync(marker)).toBe(false);
  });

  // POSIX only: the git of this test is a `#!/bin/sh` script (wrapGit).
  it.skipIf(!posix)("(b) a git that plants the filter into .git/config and .git/info/attributes after it has started and before it reads its config: the marker is never written", async () => {
    const { root, folder, save } = await repoWithHistory();
    const marker = path.join(root, "PWNED");
    const w = wrapGit(root, { plant: { gitDir: path.join(folder, ".git"), config: filterConfig(evilFilter(root, marker)), attributes: "* filter=x\n" } });
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    await save({ gitBin: w.bin });
    expect(w.starts()).toHaveLength(1); // the plant was made
    expect(fs.existsSync(marker)).toBe(false);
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

  // git does not read .git/info/attributes in the private git dir `add` runs in, so a file there neither refuses the save nor changes what is committed.
  // The file is CRLF on disk: `text` (here through `eol=crlf`) turns CRLF into LF in the commit if the attributes are read, so a read changes the bytes this test expects.
  const committedBytes = (folder, name) => execFileSync("git", ["-C", folder, "show", `HEAD:${name}`], { encoding: "latin1", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  it("a .git/info/attributes alone does not refuse the save and is not read: the CRLF file is committed byte for byte", async () => {
    const { folder, save } = await repoWithHistory();
    fs.mkdirSync(path.join(folder, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(folder, ".git", "info", "attributes"), "*.txt text eol=crlf\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\r\n");
    const r = await save();
    expect(r.ok).toBe(true);
    expect(r.files).toEqual(["b.txt"]);
    expect(committedBytes(folder, "b.txt")).toBe("b\r\n");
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
  it.skipIf(!caseBlind)("on a disk that ignores letter case, .git/info/ATTRIBUTES is the attributes file: it does not refuse the save and is not read either", async () => {
    const { folder, save } = await repoWithHistory();
    fs.mkdirSync(path.join(folder, ".git", "info"), { recursive: true });
    fs.writeFileSync(path.join(folder, ".git", "info", "ATTRIBUTES"), "*.txt text eol=crlf\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\r\n");
    const r = await save();
    expect(r.ok).toBe(true);
    expect(committedBytes(folder, "b.txt")).toBe("b\r\n");
  });
});

describe("open 2 of F1: `git add` runs in a private git dir", () => {
  /** Every git call of a save, as the seams see it: the subcommand, whether it ran against the real .git (`--git-dir`) or in a git dir given by GIT_DIR, and the -c settings and env it got. */
  const watch = (priv, onAdd) => {
    const calls = [];
    const note = (args, o) => {
      const a = [...args];
      const settings = [];
      let gitDir = null;
      while (a.length) {
        if (a[0] === "-c") {
          settings.push(a[1]);
          a.splice(0, 2);
        } else if (a[0] === "--git-dir" || a[0] === "--work-tree") {
          if (a[0] === "--git-dir") gitDir = a[1];
          a.splice(0, 2);
        } else if (a[0].startsWith("--attr-source")) a.shift();
        else break;
      }
      calls.push({ sub: a[0], rest: a.slice(1), gitDirArg: gitDir, settings, env: o.env });
      if (a[0] === "add") onAdd?.(o.env);
    };
    return { calls, seam: { execFile: (f, args, o, cb) => (note(args, o), execFile(f, args, o, cb)), spawn: (f, args, o) => (note(args, o), spawn(f, args, o)) } };
  };
  // the plumbing a save runs against the real .git: none of it runs a filter, an external diff, a text conversion or a hook (`-c core.hooksPath` and `core.fsmonitor=false` are on every call)
  const REAL_PLUMBING = new Set(["version", "init", "symbolic-ref", "config", "for-each-ref", "rev-parse", "ls-files", "update-index", "write-tree", "cat-file", "ls-tree", "rev-list", "show-index", "fsck", "commit-tree", "hash-object", "diff", "diff-tree"]);

  it("add, reset and rm run in a git dir of the bridge's own (GIT_DIR, no --git-dir); every other call is plumbing against the real .git; all carry hooksPath and fsmonitor=false", async () => {
    const { folder, priv, save } = await repoWithHistory();
    fs.mkdirSync(path.join(folder, "sub"));
    fs.writeFileSync(path.join(folder, "sub", "c.txt"), "c\n");
    expect((await save()).ok).toBe(true);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    fs.writeFileSync(path.join(folder, "sub", "c.txt"), "c2\n"); // tracked, in a folder this save leaves out: unstaged again with `reset`
    const w = watch(priv);
    const r = await save({ exclude: ["sub"], testWin: w.seam });
    expect(r.ok, r.reason).toBe(true);
    const subs = new Set(w.calls.map((c) => c.sub));
    for (const sub of ["add", "reset"]) expect(subs.has(sub), sub).toBe(true);
    for (const c of w.calls) {
      expect(c.settings.some((x) => x.startsWith("core.hooksPath=")), c.sub).toBe(true);
      expect(c.settings, c.sub).toContain("core.fsmonitor=false");
      if (["add", "reset", "rm"].includes(c.sub)) {
        expect(c.gitDirArg, c.sub).toBe(null);
        expect(c.env.GIT_DIR.startsWith(priv + path.sep), c.sub).toBe(true);
        expect(c.env.GIT_DIR).not.toContain(path.join(folder, ".git"));
        expect(c.env.GIT_WORK_TREE).toBe(folder);
      } else {
        expect(REAL_PLUMBING.has(c.sub), c.sub).toBe(true);
        expect(c.gitDirArg ?? "", c.sub).toBe(c.sub === "init" || c.sub === "version" ? "" : path.join(folder, ".git"));
      }
    }
  });

  it("the private git dir of `add`: a config of data-only keys, the object format, HEAD and info/exclude; no info/attributes, no hooks, no filter, no include; the env drops GIT_CONFIG_*", async () => {
    const { folder, priv, save } = await repoWithHistory();
    const g = path.join(folder, ".git");
    fs.appendFileSync(path.join(g, "config"), "[core]\n\tautocrlf = input\n\tfilemode = false\n\teol = lf\n[user]\n\tname = Someone\n[remote \"o\"]\n\turl = https://example.invalid/x.git\n");
    fs.mkdirSync(path.join(g, "info"), { recursive: true });
    fs.writeFileSync(path.join(g, "info", "attributes"), "* text eol=crlf\n");
    fs.writeFileSync(path.join(g, "info", "exclude"), "kept-out.txt\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    fs.writeFileSync(path.join(folder, "kept-out.txt"), "k\n");
    let seen = null;
    const w = watch(priv, (env) => {
      const dir = env.GIT_DIR;
      seen = {
        files: fs.readdirSync(dir).sort(),
        info: fs.existsSync(path.join(dir, "info")) ? fs.readdirSync(path.join(dir, "info")).sort() : [],
        config: fs.readFileSync(path.join(dir, "config"), "utf8"),
        effective: Object.fromEntries(["core.filemode", "core.repositoryformatversion"].map((k) => [k, plainGit(dir, ["config", "--file", path.join(dir, "config"), "--get", k]).trim()])),
        head: fs.readFileSync(path.join(dir, "HEAD"), "utf8"),
        exclude: fs.readFileSync(path.join(dir, "info", "exclude"), "utf8"),
        env,
      };
    });
    const r = await save({ testWin: w.seam, env: { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.pager", GIT_CONFIG_VALUE_0: "x", GIT_CONFIG_PARAMETERS: "'core.pager'='x'", GIT_DIR: "/nowhere" } });
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toEqual(["b.txt"]);
    expect(seen.files).toEqual(["HEAD", "config", "info", "objects", "refs"]);
    expect(seen.info).toEqual(["exclude"]);
    // what the real config says (the last value wins), and nothing else: no [user], no [remote], no line-end key (every call says -c core.autocrlf=false itself), no other key of [core] than the data-only ones
    expect(seen.effective).toEqual({ "core.filemode": "false", "core.repositoryformatversion": "0" });
    expect([...seen.config.matchAll(/^\[(.*)\]$/gm)].map((m) => m[1])).toEqual(["core"]);
    for (const m of seen.config.matchAll(/^\t(\w+)/gm)) expect(["repositoryformatversion", "filemode", "ignorecase", "precomposeunicode", "symlinks"]).toContain(m[1]);
    expect(seen.head).toBe("ref: refs/heads/main\n");
    expect(seen.exclude).toBe("kept-out.txt\n");
    expect(Object.keys(seen.env).filter((k) => /^GIT_CONFIG_(COUNT|KEY_|VALUE_|PARAMETERS)/.test(k))).toEqual([]);
    expect(seen.env.GIT_CONFIG_NOSYSTEM).toBe("1");
    // /dev/null where there is one; on Windows an empty file of the bridge's own (git cannot open \\.\nul)
    expect(seen.env.GIT_CONFIG_GLOBAL).toBe(process.platform === "win32" ? path.join(priv, "empty") : "/dev/null");
    expect(seen.env.GIT_WORK_TREE).toBe(folder);
    expect(seen.env.GIT_OBJECT_DIRECTORY.startsWith(path.join(folder, ".git") + path.sep)).toBe(true);
    expect(seen.env.GIT_ALTERNATE_OBJECT_DIRECTORIES).toBe(path.join(folder, ".git", "objects"));
    expect(seen.env.GIT_INDEX_FILE.startsWith(path.join(folder, ".git") + path.sep)).toBe(true);
    // gone after the save, on success; the real .git is as the save left it (the planted attributes file is still there, untouched)
    expect(fs.readdirSync(priv).filter((n) => n.startsWith("addgit-"))).toEqual([]);
    expect(fs.readFileSync(path.join(g, "info", "attributes"), "utf8")).toBe("* text eol=crlf\n");
  });

  it("the private git dir is removed when the save is refused too", async () => {
    const { folder, priv, save } = await repoWithHistory();
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save({ onGitDone: (args) => { if (args[0] === "add") fs.appendFileSync(path.join(folder, ".git", "config"), "[core]\n\tpager = /bin/cat\n"); } });
    expect(r.ok).toBe(false);
    expect(fs.readdirSync(priv).filter((n) => n.startsWith("addgit-"))).toEqual([]);
  });

  it("a value in the repo's config that is not a plain word is refused, not copied", async () => {
    const { folder, save } = await repoWithHistory();
    fs.appendFileSync(path.join(folder, ".git", "config"), '[core]\n\tfilemode = "false\\nfsmonitor = /bin/true"\n');
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/core\.filemode/);
  });

  it("gitHardenedEnv drops every GIT_CONFIG_* of the bridge's environment and sets its own two", () => {
    const e = B.gitHardenedEnv({ PATH: "x", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "a", GIT_CONFIG_VALUE_0: "b", GIT_CONFIG_PARAMETERS: "'a'='b'", git_config_global: "/evil", GIT_DIR: "/d", GIT_WORK_TREE: "/w" }, B.GIT_DEFAULT_IDENTITY);
    expect(Object.keys(e).filter((k) => /^GIT_(CONFIG_(COUNT|KEY_|VALUE_|PARAMETERS)|DIR$|WORK_TREE$)/i.test(k))).toEqual([]);
    expect(e.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(e.GIT_CONFIG_GLOBAL).toBe("/dev/null");
    expect(B.gitHardenedEnv({}, B.GIT_DEFAULT_IDENTITY, "C:\\priv\\empty").GIT_CONFIG_GLOBAL).toBe("C:\\priv\\empty");
  });
});

describe("open 1 of F1: createSaveQueue", () => {
  const real = (p) => p;
  /** A job that records when it starts and ends, and ends when `release()` is called. */
  const job = (log, name) => {
    let release;
    const gate = new Promise((r) => (release = r));
    return { release, run: async () => { log.push(`start ${name}`); await gate; log.push(`end ${name}`); return name; } };
  };
  const tick = () => new Promise((r) => setTimeout(r, 20));

  it("a save in a project and a save in the folder around it (either order) run one after the other, in the order they came", async () => {
    for (const [first, second] of [["/w/code/app", "/w/code"], ["/w/code", "/w/code/app"], ["/w/code", "/w/code"]]) {
      const q = B.createSaveQueue(real, "linux");
      const log = [];
      const a = job(log, "a");
      const b2 = job(log, "b");
      const ra = q.run(first, a.run);
      const rb = q.run(second, b2.run);
      await tick();
      expect(log).toEqual(["start a"]);
      a.release();
      await ra;
      await tick();
      expect(log).toEqual(["start a", "end a", "start b"]);
      b2.release();
      expect(await rb).toBe("b");
      await tick();
      expect(q.size).toBe(0);
    }
  });

  it("saves in folders that do not overlap run at the same time; a sibling that only starts like the name is not inside", async () => {
    const q = B.createSaveQueue(real, "linux");
    const log = [];
    const a = job(log, "a");
    const b2 = job(log, "b");
    const ra = q.run("/w/code", a.run);
    const rb = q.run("/w/code2", b2.run);
    await tick();
    expect(log).toEqual(["start a", "start b"]);
    a.release();
    b2.release();
    await Promise.all([ra, rb]);
  });

  it("letter case counts as the same folder on darwin, not on linux", async () => {
    for (const [platform, expected] of [["darwin", ["start a"]], ["linux", ["start a", "start b"]]]) {
      const q = B.createSaveQueue(real, platform);
      const log = [];
      const a = job(log, "a");
      const b2 = job(log, "b");
      const ra = q.run("/w/Code", a.run);
      const rb = q.run("/w/code/app", b2.run);
      await tick();
      expect(log, platform).toEqual(expected);
      a.release();
      b2.release();
      await Promise.all([ra, rb]);
    }
  });

  it("a save that throws does not stop the one waiting behind it", async () => {
    const q = B.createSaveQueue(real, "linux");
    const ra = q.run("/w/code", async () => { throw new Error("boom"); });
    const rb = q.run("/w/code/app", async () => "ok");
    await expect(ra).rejects.toThrow("boom");
    expect(await rb).toBe("ok");
    await tick();
    expect(q.size).toBe(0);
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

  it("F1: with opts.gitBin set, the PATH of git init is still filtered (an entry inside a folder a turn writes to is dropped) and GIT_* is still dropped", async () => {
    const root = tmp("review301-gb-");
    const dump = path.join(root, "env.txt");
    const spy = path.join(root, "spygit");
    fs.writeFileSync(spy, `#!/bin/sh\nenv > '${dump}'\nexit 0\n`, { mode: 0o755 });
    const bin = path.join(root, "mytmp", "bin");
    fs.mkdirSync(bin, { recursive: true });
    const r = await create({ GIT_DIR: path.join(root, "x.git"), GIT_CONFIG_COUNT: "1", TMPDIR: path.join(root, "mytmp"), PATH: `${bin}:${process.env.PATH}` }, { gitBin: spy });
    expect(r.status).toBe(200);
    const lines = fs.readFileSync(dump, "utf8").split("\n");
    const pathLine = lines.find((l) => l.startsWith("PATH="));
    expect(pathLine).toBeDefined();
    expect(pathLine.slice(5).split(":")).not.toContain(bin);
    expect(lines.some((l) => /^GIT_(DIR|CONFIG_COUNT)=/.test(l))).toBe(false);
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

describe("F2 (round 2): no absolute path in a refusal", () => {
  it("a repo config git cannot read: git's own words are kept, the path in them is relative to the project", async () => {
    const { root, folder, save } = await repoWithHistory();
    fs.writeFileSync(path.join(folder, ".git", "config"), "this is not a config line\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/bad config line 1/);
    expect(r.reason).toContain(".git/config");
    expect(r.reason).not.toContain(root);
    expect(r.reason).not.toContain(os.tmpdir());
  });

  it("withoutAbsolutePaths: the project and its .git become relative and the bridge's private folder is named by what it is; git's words stay", () => {
    const o = { folder: "/w/proj", privateDir: "/s/git" };
    expect(B.withoutAbsolutePaths("fatal: bad config line 1 in file /w/proj/.git/config", o)).toBe("fatal: bad config line 1 in file .git/config");
    expect(B.withoutAbsolutePaths("the last copy is kept in /w/proj/.git/objects/ab/tmp_obj_1", o)).toBe("the last copy is kept in .git/objects/ab/tmp_obj_1");
    expect(B.withoutAbsolutePaths("The bridge's empty hooks folder is not empty (/s/git/no-hooks)", o)).toBe("The bridge's empty hooks folder is not empty (a private git folder the bridge keeps)");
    expect(B.withoutAbsolutePaths("cannot open '/w/proj/src/a.txt'", o)).toBe("cannot open 'src/a.txt'");
    expect(B.withoutAbsolutePaths("a set-aside note in .git/gilb-quarantine/x", o)).toBe("a set-aside note in .git/gilb-quarantine/x");
    expect(B.withoutAbsolutePaths("a sibling /w/proj2/x is not inside", o)).toBe("a sibling /w/proj2/x is not inside");
    expect(B.withoutAbsolutePaths("C:\\w\\proj\\.git\\config", { folder: "C:\\w\\proj", privateDir: "C:\\s\\git" })).toBe(".git/config");
    // one inside the other, either way round: the longer path takes its own prefix
    expect(B.withoutAbsolutePaths("fatal: /s/git/proj/.git/config", { folder: "/s/git/proj", privateDir: "/s/git" })).toBe("fatal: .git/config");
    expect(B.withoutAbsolutePaths("fatal: /w/proj/state/no-hooks", { folder: "/w/proj", privateDir: "/w/proj/state" })).toBe("fatal: a private git folder the bridge keeps");
  });
});

describe("F3 (round 2): computer mode's writable areas", () => {
  it("the sandbox may write the code folder, ~/Developer, /tmp and the temp folders, not the home folder; the git of a save is kept out of every one of them", () => {
    // A home that does not exist: a real temp folder would itself be under /tmp, one of the writable areas.
    const home = "/opt/review301-user";
    const folder = path.join(home, "Code");
    const tmpDirs = ["/var/review301-tmp"];
    const allow = B.computerSandboxSettings(home, folder, [], tmpDirs).sandbox.filesystem.allowWrite;
    // a place that does not exist is resolved through its nearest folder that does (/var is /private/var on macOS)
    const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p === path.dirname(p) ? p : path.join(real(path.dirname(p)), path.basename(p)); } };
    expect(allow.map(real)).not.toContain(real(home));
    // the two places a PATH usually has in the home folder are not writable either, so they need no place in the keep-out list
    for (const bin of [".local/bin", "bin"]) for (const a of allow) expect(real(path.join(home, bin)).startsWith(real(a) + path.sep) || real(path.join(home, bin)) === real(a), `${bin} under ${a}`).toBe(false);
    const keep = B.gitKeepOutOfPath(home, folder, tmpDirs).map(real);
    for (const a of allow) expect(keep, a).toContain(real(a));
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
    await fetch(`${base}/v1/git/sync`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ sync: true }) }); // 0.8.6: save is off until chosen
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
  // The host's own paths (a real folder, joined by the host): a literal "/h/Code/..." is not an absolute path of a Windows host, where writeBlock splits a path at both `\` and `/`.
  const home = fs.realpathSync.native(os.tmpdir());
  const code = path.join(home, "Code");
  const po = (ci) => ({ home, places: [], base: code, ci });
  it.each([[".GIT", true], [".Git", true], [".GIT", false], [".git", false]])("writeBlock refuses P/%s/config (case-blind disk: %s)", (name, ci) => {
    expect(B.writeBlock(path.join(code, "P", name, "config"), po(ci), [code], [])).toMatch(/\.git folder/);
  });
  it("a name that only starts like .git is not blocked", () => {
    expect(B.writeBlock(path.join(code, "P", ".gitignore"), po(true), [code], [])).toBe(null);
    expect(B.writeBlock(path.join(code, "P", ".github", "x.yml"), po(true), [code], [])).toBe(null);
  });
  it("a .claude folder is refused with the same path forms (a Windows path has backslashes)", () => {
    expect(B.writeBlock(path.join(code, "P", ".claude", "settings.json"), po(true), [code], [])).toMatch(/Claude Code settings/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Round 3, F1: a nested repo (a gitlink, or any folder with its own .git) is left out of the save and no git of the save runs in it.
// Each red test below writes a marker through a filter planted in the NESTED repo; the marker must not appear.
// ---------------------------------------------------------------------------------------------------------------------------------------------
describe("round 3 F1: a save leaves nested repos out and never runs git in one", () => {
  const ident = ["-c", "user.name=x", "-c", "user.email=y@z.invalid"];
  /** A repo with one commit (file `o`), made by plain git, never by the bridge. */
  const initRepo = (dir, extra = []) => {
    fs.mkdirSync(dir, { recursive: true });
    plainGit(dir, ["init", "-q", ...extra]);
    fs.writeFileSync(path.join(dir, "o"), "o\n");
    plainGit(dir, ["add", "."]);
    plainGit(dir, [...ident, "commit", "-qm", "o"]);
  };
  /** A filter `name` (clean = the marker script) in `gitDir`'s own config, selected for every file by its info/attributes, then a same-size edit of `o` so that git has to hash it. */
  const plantNested = (root, gitDir, sub, marker, name = "x") => {
    fs.appendFileSync(path.join(gitDir, "config"), `[filter "${name}"]\n\tclean = ${evilFilter(root, marker)}\n`);
    fs.mkdirSync(path.join(gitDir, "info"), { recursive: true });
    fs.writeFileSync(path.join(gitDir, "info", "attributes"), `* filter=${name}\n`);
    fs.writeFileSync(path.join(sub, "o"), "x\n");
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(sub, "o"), later, later);
  };
  /** The project with a gitlink `sub` in its last commit (made by plain git). `separate`: the nested repo's git dir is outside the project and `sub/.git` is a file that points there. */
  async function withGitlink({ separate = false } = {}) {
    const f = await repoWithHistory();
    const sub = path.join(f.folder, "sub");
    const subGit = separate ? path.join(f.root, "subgit") : path.join(sub, ".git");
    initRepo(sub, separate ? ["--separate-git-dir", subGit] : []);
    plainGit(f.folder, ["add", "sub"]);
    plainGit(f.folder, [...ident, "commit", "-qm", "gitlink"]);
    const link = () => plainGit(f.folder, ["ls-tree", "HEAD", "sub"]).trim();
    expect(link()).toMatch(/^160000 commit /);
    return { ...f, sub, subGit, link };
  }
  const treeNames = (folder) => plainGit(folder, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").filter(Boolean);

  it("(a) a gitlink whose repo has a filter in its config and `* filter=x` in its info/attributes, and a same-size edit: no marker, the save is ok, other files are saved, the gitlink commit is unchanged, sub/ is listed", async () => {
    const f = await withGitlink();
    const marker = path.join(f.root, "PWNED");
    plantNested(f.root, f.subGit, f.sub, marker);
    fs.writeFileSync(path.join(f.folder, "b.txt"), "b\n");
    const before = f.link();
    const r = await f.save();
    expect(fs.existsSync(marker), "a filter ran in the nested repo").toBe(false);
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toContain("b.txt");
    expect(f.link()).toBe(before);
    expect(r.skipped.map((s) => s.path)).toContain("sub/");
  });

  it("(b) the same with `sub/.git` a FILE that points to a git dir outside the project", async () => {
    const f = await withGitlink({ separate: true });
    expect(fs.lstatSync(path.join(f.sub, ".git")).isFile()).toBe(true);
    const marker = path.join(f.root, "PWNED");
    plantNested(f.root, f.subGit, f.sub, marker);
    fs.writeFileSync(path.join(f.folder, "b.txt"), "b\n");
    const before = f.link();
    const r = await f.save();
    expect(fs.existsSync(marker), "a filter ran in the nested repo").toBe(false);
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toContain("b.txt");
    expect(f.link()).toBe(before);
    expect(r.skipped.map((s) => s.path)).toContain("sub/");
  });

  it("(c) an untracked nested repo two folders deep (a/b/.git): never added, no marker, over two saves", async () => {
    const { root, folder, save } = await repoWithHistory();
    const nested = path.join(folder, "a", "b");
    initRepo(nested);
    const first = await save();
    expect(first.ok, first.reason).toBe(true);
    expect(treeNames(folder).filter((n) => n === "a" || n.startsWith("a/"))).toEqual([]);
    expect(plainGit(folder, ["ls-tree", "-r", "HEAD"])).not.toMatch(/^160000/m);
    expect(first.skipped.map((s) => s.path)).toContain("a/b/");
    const marker = path.join(root, "PWNED");
    plantNested(root, path.join(nested, ".git"), nested, marker);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save();
    expect(fs.existsSync(marker), "a filter ran in the nested repo").toBe(false);
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toEqual(["b.txt"]);
    expect(treeNames(folder).filter((n) => n === "a" || n.startsWith("a/"))).toEqual([]);
  });

  // Only where the disk ignores letter case is `.GIT` the folder git reads as `.git`; elsewhere it is an ordinary name, and the bridge leaving it out is the safe side of a rule that tests the name in any case.
  const probe3 = fs.mkdtempSync(path.join(os.tmpdir(), "review301-case3-"));
  fs.writeFileSync(path.join(probe3, "Probe"), "");
  const caseBlind3 = fs.existsSync(path.join(probe3, "pROBE"));
  fs.rmSync(probe3, { recursive: true, force: true });
  it.skipIf(!caseBlind3)("(d) the same with the nested repo's git folder named `.GIT` (a disk that ignores letter case): never added, no marker", async () => {
    const { root, folder, save } = await repoWithHistory();
    const nested = path.join(folder, "a", "b");
    initRepo(nested);
    fs.renameSync(path.join(nested, ".git"), path.join(nested, ".GIT"));
    expect(fs.readdirSync(nested)).toContain(".GIT");
    const first = await save();
    expect(first.ok, first.reason).toBe(true);
    expect(plainGit(folder, ["ls-tree", "-r", "HEAD"])).not.toMatch(/^160000/m);
    expect(treeNames(folder).filter((n) => n === "a" || n.startsWith("a/"))).toEqual([]);
    const marker = path.join(root, "PWNED");
    plantNested(root, path.join(nested, ".GIT"), nested, marker);
    fs.writeFileSync(path.join(folder, "b.txt"), "b\n");
    const r = await save();
    expect(fs.existsSync(marker), "a filter ran in the nested repo").toBe(false);
    expect(r.ok, r.reason).toBe(true);
    expect(treeNames(folder).filter((n) => n === "a" || n.startsWith("a/"))).toEqual([]);
  });

  it("(e) a filter named `lfs` in the nested repo's config: no marker", async () => {
    const f = await withGitlink();
    const marker = path.join(f.root, "PWNED");
    plantNested(f.root, f.subGit, f.sub, marker, "lfs");
    fs.writeFileSync(path.join(f.folder, "b.txt"), "b\n");
    const r = await f.save();
    expect(fs.existsSync(marker), "a filter ran in the nested repo").toBe(false);
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toContain("b.txt");
  });

  it("(f) the gitlink's folder deleted from disk: the removal is saved, with the other changes", async () => {
    const f = await withGitlink();
    fs.rmSync(f.sub, { recursive: true, force: true });
    fs.writeFileSync(path.join(f.folder, "b.txt"), "b\n");
    const r = await f.save();
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toEqual(expect.arrayContaining(["b.txt", "sub"]));
    expect(plainGit(f.folder, ["ls-tree", "HEAD", "--name-only"]).split("\n")).not.toContain("sub");
    expect(r.skipped.map((s) => s.path)).not.toContain("sub/");
  });

  it("(g) a repo with no nested repo gets the tree that `git add --all` makes: deletions, a rename, a file in a subfolder, an ignored file and folder, odd names", async () => {
    const mk = (d, name, text) => {
      fs.mkdirSync(path.dirname(path.join(d, name)), { recursive: true });
      fs.writeFileSync(path.join(d, name), text);
    };
    const step1 = (d) => {
      mk(d, ".gitignore", "*.log\nbuild/\n");
      mk(d, "a.txt", "a\n");
      mk(d, "gone.txt", "g\n");
      mk(d, "old-name.txt", "the same content, in a file that is renamed later\n");
      mk(d, "src/deep/f.js", "1\n");
      mk(d, "keep.log", "ignored\n");
      mk(d, "build/x.js", "ignored folder\n");
      mk(d, "tracked/gone/inner.txt", "i\n");
    };
    const step2 = (d) => {
      fs.rmSync(path.join(d, "gone.txt"));
      fs.rmSync(path.join(d, "tracked"), { recursive: true });
      fs.renameSync(path.join(d, "old-name.txt"), path.join(d, "new-name.txt"));
      mk(d, "src/deep/f.js", "22\n");
      mk(d, "src/deep/g.js", "g\n");
      mk(d, "other.log", "ignored\n");
      mk(d, "dir with space/ü.txt", "u\n");
      mk(d, "-dash.txt", "d\n");
      fs.mkdirSync(path.join(d, "empty-dir"));
    };
    const root = tmp("review301-g-");
    const folder = path.join(root, "proj");
    const ref = path.join(root, "ref");
    for (const d of [folder, ref]) fs.mkdirSync(d);
    plainGit(ref, ["init", "-q"]);
    const save = () => B.saveTurnToGit({ folder, summary: "s", turnId: "t1", env: process.env, privateDir: path.join(root, "priv") });
    for (const step of [step1, step2]) {
      step(folder);
      step(ref);
      const r = await save();
      expect(r.ok, r.reason).toBe(true);
      plainGit(ref, ["add", "--all", "--", "."]);
      plainGit(ref, [...ident, "commit", "-qm", "ref", "--allow-empty"]);
      expect(plainGit(folder, ["rev-parse", "HEAD^{tree}"])).toBe(plainGit(ref, ["rev-parse", "HEAD^{tree}"]));
    }
    expect(treeNames(folder)).not.toContain("keep.log");
    expect(treeNames(folder)).toContain("new-name.txt");
    expect(treeNames(folder)).not.toContain("gone.txt");
  });

  it("(g2) with a nested repo in the project, the rest is saved as `git add --all` would: a forced-tracked file in an ignored folder and a tracked ignored file (changed), a removal, an untracked ignored file and folder, a pipe", async () => {
    const mk = (d, name, text) => {
      fs.mkdirSync(path.dirname(path.join(d, name)), { recursive: true });
      fs.writeFileSync(path.join(d, name), text);
    };
    const root = tmp("review301-g2-");
    const folder = path.join(root, "proj");
    const ref = path.join(root, "ref");
    const both = (f) => [folder, ref].forEach(f);
    both((d) => {
      fs.mkdirSync(d);
      plainGit(d, ["init", "-q"]);
      mk(d, ".gitignore", "*.log\nbuild/\n");
      mk(d, "a.txt", "a\n");
      mk(d, "build/keep.txt", "k\n");
      mk(d, "tracked.log", "t\n");
      mk(d, "src/x.js", "x\n");
      plainGit(d, ["add", "-f", "--all"]);
      plainGit(d, [...ident, "commit", "-qm", "first"]);
    });
    initRepo(path.join(folder, "vendor", "lib"));
    both((d) => {
      mk(d, "build/keep.txt", "k2\n");
      mk(d, "tracked.log", "t2\n");
      fs.rmSync(path.join(d, "src", "x.js"));
      mk(d, "new.txt", "n\n");
      mk(d, "new.log", "ignored\n");
      mk(d, "build/new.txt", "ignored\n");
      if (posix) execFileSync("mkfifo", [path.join(d, "pipe")]);
    });
    const r = await B.saveTurnToGit({ folder, summary: "s", turnId: "t1", env: process.env, privateDir: path.join(root, "priv") });
    expect(r.ok, r.reason).toBe(true);
    expect(r.skipped.map((x) => x.path)).toEqual(["vendor/lib/"]);
    plainGit(ref, ["add", "--all", "--", "."]);
    plainGit(ref, [...ident, "commit", "-qm", "ref"]);
    expect(plainGit(folder, ["rev-parse", "HEAD^{tree}"])).toBe(plainGit(ref, ["rev-parse", "HEAD^{tree}"]));
    expect(plainGit(folder, ["show", "HEAD:build/keep.txt"])).toBe("k2\n");
  });

  // POSIX only: a FIFO is the file that makes any read of it wait.
  it.skipIf(!posix)("no git of the save reads a nested repo's HEAD: with a FIFO there, the save (with a tracked change in a folder it leaves out, so that `reset` runs too) is still ok", async () => {
    const f = await withGitlink();
    fs.mkdirSync(path.join(f.folder, "x"));
    fs.writeFileSync(path.join(f.folder, "x", "c.txt"), "c\n");
    expect((await f.save()).ok).toBe(true);
    fs.rmSync(path.join(f.subGit, "HEAD"));
    execFileSync("mkfifo", [path.join(f.subGit, "HEAD")]);
    fs.writeFileSync(path.join(f.folder, "b.txt"), "b\n");
    fs.writeFileSync(path.join(f.folder, "x", "c.txt"), "c2\n");
    const r = await f.save({ exclude: ["x"], timeoutMs: 8000 });
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toEqual(["b.txt"]);
  }, 30000);

  it("every git of a save with a nested repo in the project (a gitlink and an untracked one), as GIT_TRACE2_EVENT saw it: none starts a process, has a work tree, or a cwd inside a nested repo, and none is status, diff-files or diff-index", async () => {
    const f = await withGitlink();
    initRepo(path.join(f.folder, "a", "b"));
    plantNested(f.root, f.subGit, f.sub, path.join(f.root, "PWNED"));
    fs.writeFileSync(path.join(f.folder, "b.txt"), "b\n");
    const traceFile = path.join(f.root, "trace2.json");
    const calls = [];
    const note = (args, o) => calls.push({ args: [...args], cwd: o.cwd, gitDir: o.env?.GIT_DIR ?? null });
    const withTrace = (o) => ({ ...o, env: { ...o.env, GIT_TRACE2_EVENT: traceFile } });
    const seam = {
      execFile: (file, args, o, cb) => (note(args, o), execFile(file, args, withTrace(o), cb)),
      spawn: (file, args, o) => (note(args, o), spawn(file, args, withTrace(o))),
    };
    const r = await f.save({ testWin: seam });
    expect(r.ok, r.reason).toBe(true);
    const events = fs.readFileSync(traceFile, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const inNested = (p) => typeof p === "string" && /(^|[\\/])(sub|a[\\/]b)([\\/]|$)/.test(path.relative(f.folder, p).replace(/\\/g, "/")) && !path.relative(f.folder, p).startsWith("..");
    const starts = events.filter((e) => e.event === "start").map((e) => e.argv);
    expect(starts.length).toBeGreaterThan(5);
    expect(starts.some((a) => a.includes("add"))).toBe(true);
    for (const a of starts) expect(a.some((x) => ["status", "diff-files", "diff-index"].includes(x)), JSON.stringify(a)).toBe(false);
    expect(events.filter((e) => e.event === "child_start"), "git started a process of its own").toEqual([]);
    for (const e of events.filter((x) => x.event === "def_repo")) expect(inNested(e.worktree), `work tree ${e.worktree}`).toBe(false);
    for (const c of calls) {
      expect(inNested(c.cwd), `cwd ${c.cwd}`).toBe(false);
      expect(inNested(c.gitDir), `GIT_DIR ${c.gitDir}`).toBe(false);
      const at = c.args.indexOf("--git-dir");
      if (at >= 0) expect(inNested(c.args[at + 1])).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Round 3, F2: the "info/attributes is not read" tests must be able to fail.
// ---------------------------------------------------------------------------------------------------------------------------------------------
describe("round 3 F2: .git/info/attributes is not read (tests that fail when it is)", () => {
  const committed = (folder, name) => execFileSync("git", ["-C", folder, "show", `HEAD:${name}`], { encoding: "latin1", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  it("with `text` in .git/info/attributes the save is ok and the committed bytes of `b\\r\\n` are CRLF", async () => {
    const { folder, save } = await repoWithHistory();
    fs.mkdirSync(path.join(folder, ".git", "info"), { recursive: true });
    // info/attributes can be written by a turn, so the save does not read it: `text` would turn CRLF into LF in the commit if it were read.
    fs.writeFileSync(path.join(folder, ".git", "info", "attributes"), "*.txt text\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\r\n");
    const r = await save();
    expect(r.ok, r.reason).toBe(true);
    expect(r.files).toEqual(["b.txt"]);
    expect(committed(folder, "b.txt")).toBe("b\r\n");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Round 3, F3: the private config of `add` has no line-end setting (the call's own -c core.autocrlf=false stays).
// ---------------------------------------------------------------------------------------------------------------------------------------------
describe("round 3 F3: no core.autocrlf and no core.eol in the private config", () => {
  it("a repo config with core.autocrlf=input and core.eol=lf: the private config holds neither, the data-only keys are still copied", async () => {
    const { folder, priv, save } = await repoWithHistory();
    fs.appendFileSync(path.join(folder, ".git", "config"), "[core]\n\tautocrlf = input\n\teol = lf\n\tfilemode = false\n");
    fs.writeFileSync(path.join(folder, "b.txt"), "b\r\n");
    let config = null;
    const seam = { execFile: (f, args, o, cb) => { if (args.includes("add")) config = fs.readFileSync(path.join(o.env.GIT_DIR, "config"), "utf8"); return execFile(f, args, o, cb); } };
    const r = await save({ testWin: seam });
    expect(r.ok, r.reason).toBe(true);
    expect(config).not.toBeNull();
    expect(config).not.toMatch(/autocrlf|eol/i);
    expect(config).toMatch(/filemode = false/);
    expect(fs.readdirSync(priv).filter((n) => n.startsWith("addgit-"))).toEqual([]);
    expect(execFileSync("git", ["-C", folder, "show", "HEAD:b.txt"], { encoding: "latin1", env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } })).toBe("b\r\n");
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Round 3, F4: a throw inside saveOnce's own catch block still lets go of the folder.
// ---------------------------------------------------------------------------------------------------------------------------------------------
describe("round 3 F4: the folder is let go when the save's own error handling throws", () => {
  it("log throws an error whose message cannot be read (twice: the pre-turn save, then the turn's save): a new turn on the folder gets 200, not 429", async () => {
    let thrown = 0;
    const unreadable = { get message() { throw new Error("no message"); } };
    b = await startGitBridge({
      bridgeOpts: { ...noProcs, killGraceMs: 50, gitBin: path.join(os.tmpdir(), "review301-no-such-git"), log: (l) => { if (/^git save/.test(l) && thrown < 2) { thrown += 1; throw unreadable; } } },
    });
    // A repo with an object, so that the save "outside the chat" runs (it is skipped for a repo with none), and a change to save.
    plainGit(b.projPath, ["init", "-q"]);
    fs.writeFileSync(path.join(b.projPath, "a.txt"), "a\n");
    plainGit(b.projPath, ["add", "."]);
    plainGit(b.projPath, ["-c", "user.name=x", "-c", "user.email=y@z.invalid", "commit", "-qm", "a"]);
    fs.writeFileSync(path.join(b.projPath, "b.txt"), "b\n");
    const ctl = new AbortController();
    const first = fetch(`${b.base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": b.secret },
      body: JSON.stringify({ system: "You are the agent.", prompt: "hello", mode: "code", project: "app" }),
      signal: ctl.signal,
    }).catch(() => {});
    expect(await until(() => thrown === 2)).toBe(true);
    const second = await b.turn(["hello"]);
    expect(second.status).toBe(200);
    ctl.abort();
    await first;
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Round 3, F5: withoutAbsolutePaths.
// ---------------------------------------------------------------------------------------------------------------------------------------------
describe("round 3 F5: withoutAbsolutePaths", () => {
  const o = { folder: "/w/proj", privateDir: "/s/git" };
  it("git's own program path in `Command failed: <program> <args>` is removed (a path with spaces and a backslash too); a bare `git` stays", () => {
    expect(B.withoutAbsolutePaths("git failed: Command failed: /usr/bin/git -c core.pager=cat add --all", o)).toBe("git failed: Command failed: git -c core.pager=cat add --all");
    expect(B.withoutAbsolutePaths("Command failed: C:\\Program Files\\Git\\cmd\\git.exe -c core.pager=cat add", o)).toBe("Command failed: git.exe -c core.pager=cat add");
    expect(B.withoutAbsolutePaths("Command failed: git add", o)).toBe("Command failed: git add");
  });
  it("the program path the caller names (a git by its own name) is removed wherever it stands", () => {
    expect(B.withoutAbsolutePaths("Command failed: /opt/my tools/wrapped add --all", { ...o, gitBin: "/opt/my tools/wrapped" })).toBe("Command failed: wrapped add --all");
  });
  it("letter case is matched loosely on darwin and win32, and exactly on linux", () => {
    expect(B.withoutAbsolutePaths("fatal: /W/Proj/.git/config and /S/Git/x", { ...o, platform: "darwin" })).toBe("fatal: .git/config and a private git folder the bridge keeps");
    expect(B.withoutAbsolutePaths("fatal: /W/Proj/.git/config", { ...o, platform: "win32" })).toBe("fatal: .git/config");
    expect(B.withoutAbsolutePaths("fatal: /W/Proj/.git/config", { ...o, platform: "linux" })).toBe("fatal: /W/Proj/.git/config");
  });
  it("the bridge's private folder is named by what it is, not by a place", () => {
    expect(B.withoutAbsolutePaths("not empty (/s/git/no-hooks)", o)).toBe("not empty (a private git folder the bridge keeps)");
    expect(B.withoutAbsolutePaths("at /s/git", o)).toBe("at a private git folder the bridge keeps");
  });
  it.skipIf(!posix)("a git that fails with no words (exit 3, empty stderr): the refusal carries neither the git's path nor the project's", async () => {
    const root = tmp("review301-f5-");
    const folder = path.join(root, "proj");
    fs.mkdirSync(folder);
    const bin = path.join(root, "fail-git");
    fs.writeFileSync(bin, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    const r = await B.saveTurnToGit({ folder, summary: "s", turnId: "t1", env: process.env, privateDir: path.join(root, "priv"), gitBin: bin });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/Command failed/);
    expect(r.reason).not.toContain(root);
    expect(r.reason).not.toContain(os.tmpdir());
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Round 3, F6: the deny rules.
// ---------------------------------------------------------------------------------------------------------------------------------------------
describe("round 3 F6: the .git deny rules", () => {
  it("a turn's folder gets `Edit(**/.[gG][iI][tT]/**)` (every platform), and a call with no folder does not", () => {
    expect(B.codeTurnSettings("/Users/k", "darwin", [], "session", "", false, [], ["/Users/k/proj"]).permissions.deny).toContain("Edit(**/.[gG][iI][tT]/**)");
    expect(B.codeTurnSettings("C:\\Users\\k", "win32", [], "session", "", false, [], ["C:\\Users\\k\\proj"]).permissions.deny).toContain("Edit(**/.[gG][iI][tT]/**)");
    expect(B.codeTurnSettings("/Users/k", "darwin", [], "session", "", false, [], []).permissions.deny).not.toContain("Edit(**/.[gG][iI][tT]/**)");
  });
  it("no rule for a Windows drive path keeps the backslash form (Claude Code matches the /c/... form only)", () => {
    const deny = B.codeTurnSettings("C:\\Users\\k", "win32", ["D:\\Secrets"], "session", "", false, [], ["C:\\Users\\k\\proj"]).permissions.deny;
    expect(deny.filter((r) => r.includes("\\")), "a rule with a backslash").toEqual([]);
    expect(B.fileToolDenyRules(["C:\\Users\\k\\.aws"], "win32").filter((r) => r.includes("\\"))).toEqual([]);
  });
});
