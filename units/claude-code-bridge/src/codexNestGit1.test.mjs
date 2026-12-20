// @vitest-environment node
/**
 * S-NESTGIT-1: a NEW nested git repository made in a Codex code turn stays, but after the turn nothing in it can run a program later.
 * Unit tests with made-up git directories in a temp folder, on the three systems' name rules (darwin, linux, win32; the folder itself is the host's real one).
 * NESTGIT_BRIDGE (a path to another bridge.mjs) points the tests at an older build, to show them failing before the change.
 */
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const B = await import(process.env.NESTGIT_BRIDGE ? process.env.NESTGIT_BRIDGE : "../bridge/bridge.mjs");
const { scanCodexFolder, quarantineNewToolNames, parseGitConfig, cleanGitConfigRows, codexGitCleanedNote, createCodexFolderGuard, codexLeftoverMayRun } = B;

const scratch = [];
afterAll(() => { for (const d of scratch) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (n) => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `nestgit1-${n}-`))); scratch.push(d); return d; };
const put = (f, t = "x", mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t, mode ? { mode } : undefined); };
const text = (f) => fs.readFileSync(f, "utf8");
const exists = (f) => { try { fs.lstatSync(f); return true; } catch { return false; } };
const CLONE_CONFIG = "[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n\tlogallrefupdates = true\n\tignorecase = true\n\tprecomposeunicode = true\n[remote \"origin\"]\n\turl = /somewhere/small\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch \"main\"]\n\tremote = origin\n\tmerge = refs/heads/main\n";

/** A made-up git directory: HEAD, objects/, refs/, config, hooks/ with the samples a clone has. */
function makeGitDir(g, config = CLONE_CONFIG) {
  put(path.join(g, "HEAD"), "ref: refs/heads/main\n");
  fs.mkdirSync(path.join(g, "objects"), { recursive: true });
  fs.mkdirSync(path.join(g, "refs", "heads"), { recursive: true });
  put(path.join(g, "config"), config);
  put(path.join(g, "hooks", "pre-commit.sample"), "#!/bin/sh\n");
  put(path.join(g, "hooks", "pre-push.sample"), "#!/bin/sh\n");
}

for (const platform of ["darwin", "linux", "win32"]) {
  describe(`S-NESTGIT-1 the new git repository is cleaned after the turn (${platform} name rules)`, () => {
    const scanOf = async (folder) => { const r = await scanCodexFolder({ folder, platform, deniedIds: null }); expect(r.ok).toBe(true); return r.scan; };
    /** `before(folder)` makes what exists when the turn begins, `turn(folder)` what the turn makes; returns the quarantine result and the pieces. */
    async function afterTurn(name, before, turn) {
      const d = tmp(name); const folder = path.join(d, "p"); const root = path.join(d, "q");
      fs.mkdirSync(folder, { recursive: true });
      before?.(folder, d);
      const scan = await scanOf(folder);
      turn(folder, d);
      const r = await quarantineNewToolNames({ folder, platform, before: scan, root, stamp: "S", git: true });
      expect(r.ok).toBe(true);
      return { r, folder, root, d, qd: path.join(root, "S") };
    }
    const planted = (folder) => makeGitDir(path.join(folder, "sub", ".git"));

    it("a planted hook is moved to the quarantine, hooks/ is left empty, the person is told", async () => {
      const { r, folder, qd } = await afterTurn("hook", null, (f) => { planted(f); put(path.join(f, "sub", ".git", "hooks", "pre-commit"), "#!/bin/sh\ntouch /tmp/pwned\n", 0o755); });
      expect(r.failed).toEqual([]);
      expect(r.cleaned).toEqual([{ rel: "sub", hooks: 1, keys: [] }]);
      expect(fs.readdirSync(path.join(folder, "sub", ".git", "hooks"))).toEqual([]);
      expect(text(path.join(qd, "sub", ".git", "hooks", "pre-commit"))).toContain("pwned");
      expect(codexGitCleanedNote(r.cleaned[0])).toBe("The bridge removed from the new git repository in sub what could run a program later: 1 hook.");
      expect(exists(path.join(folder, "sub", ".git", "HEAD"))).toBe(true); // the repository itself stays
    });

    for (const [name, line] of [["core.hooksPath", "\thookspath = /tmp/h"], ["core.fsmonitor", "\tfsmonitor = touch /tmp/x"], ["core.sshCommand", "\tsshCommand = sh -c evil"], ["filter.x.clean", null], ["include.path", null], ["alias.x", null], ["core.pager", "\tpager = sh -c evil"], ["core.editor", "\teditor = evil"], ["core.worktree", "\tworktree = /"], ["credential.helper", null], ["gpg.program", null], ["uploadpack.packObjectsHook", null], ["diff.x.textconv", null], ["includeIf.gitdir:/.path", null]]) {
      it(`${name} in the config is dropped, the allowed keys stay, the original is set aside`, async () => {
        const extra = {
          "filter.x.clean": "[filter \"x\"]\n\tclean = sh -c evil\n", "include.path": "[include]\n\tpath = /tmp/evil.cfg\n", "alias.x": "[alias]\n\tx = !sh -c evil\n",
          "credential.helper": "[credential]\n\thelper = !evil\n", "gpg.program": "[gpg]\n\tprogram = evil\n", "uploadpack.packObjectsHook": "[uploadpack]\n\tpackObjectsHook = evil\n",
          "diff.x.textconv": "[diff \"x\"]\n\ttextconv = evil\n", "includeIf.gitdir:/.path": "[includeIf \"gitdir:/\"]\n\tpath = /tmp/evil.cfg\n",
        }[name] ?? `[${name.split(".")[0]}]\n${line}\n`;
        const { r, folder, qd } = await afterTurn("cfg", null, (f) => makeGitDir(path.join(f, "sub", ".git"), CLONE_CONFIG + extra));
        expect(r.failed).toEqual([]);
        expect(r.cleaned).toHaveLength(1);
        expect(r.cleaned[0].keys).toHaveLength(1);
        expect(r.cleaned[0].keys[0].toLowerCase()).toBe(name.toLowerCase());
        expect(text(path.join(folder, "sub", ".git", "config"))).toBe(CLONE_CONFIG); // the allowed keys, as they were
        expect(text(path.join(qd, "sub", ".git", "config"))).toContain(extra.split("\n")[0]); // the original is in the quarantine
      });
    }

    it("alias.x = !sh is dropped even when written in an odd way: key after the header, upper case, quotes, continuation", async () => {
      const cfg = CLONE_CONFIG + "[ALIAS] x = !sh -c evil\n[Core]\n\tFsMonitor = \"touch /tmp/x\"\n\tpager = a \\\n b\n[core]\n\thooksPath\n";
      const { r, folder } = await afterTurn("odd", null, (f) => makeGitDir(path.join(f, "sub", ".git"), cfg));
      expect(r.cleaned[0].keys).toEqual(["alias.x", "core.fsmonitor", "core.pager", "core.hookspath"]);
      expect(text(path.join(folder, "sub", ".git", "config"))).toBe(CLONE_CONFIG);
    });

    it("a clean git clone (hooks are only samples, config in git's own form): nothing is removed, no note", async () => {
      const { r, folder } = await afterTurn("clean", null, (f) => planted(f));
      expect(r.cleaned).toEqual([]);
      expect(r.failed).toEqual([]);
      expect(r.moved).toEqual([]);
      expect(text(path.join(folder, "sub", ".git", "config"))).toBe(CLONE_CONFIG);
      expect(fs.readdirSync(path.join(folder, "sub", ".git", "hooks"))).toEqual([]); // the samples were set aside, quietly
    });

    it("a .git FILE that points outside the folder is set aside like the other tool names; what it pointed at is not touched", async () => {
      const { r, folder, d, qd } = await afterTurn("fileout", null, (f, d0) => {
        makeGitDir(path.join(d0, "outside-git"));
        put(path.join(d0, "outside-git", "hooks", "pre-commit"), "OUT");
        fs.mkdirSync(path.join(f, "sub"), { recursive: true });
        put(path.join(f, "sub", ".git"), `gitdir: ${path.join(d0, "outside-git")}\n`);
        fs.mkdirSync(path.join(f, "sub2"));
        put(path.join(f, "sub2", ".git"), "gitdir: ../../outside-git\n"); // relative, outside
        fs.mkdirSync(path.join(f, "sub3"));
        put(path.join(f, "sub3", ".git"), "gitdir: nowhere/at/all\n"); // does not resolve
      });
      expect(r.moved.map((m) => m.rel).sort()).toEqual(["sub/.git", "sub2/.git", "sub3/.git"]);
      expect(exists(path.join(folder, "sub", ".git"))).toBe(false);
      expect(exists(path.join(qd, "sub", ".git"))).toBe(true);
      expect(text(path.join(d, "outside-git", "hooks", "pre-commit"))).toBe("OUT");
    });

    it("a .git FILE that points to hidden/x inside the folder: that folder is cleaned (hook moved, fsmonitor dropped), the file stays", async () => {
      const { r, folder, qd } = await afterTurn("filein", null, (f) => {
        makeGitDir(path.join(f, "hidden", "x"), CLONE_CONFIG + "[core]\n\tfsmonitor = touch /tmp/x\n");
        put(path.join(f, "hidden", "x", "hooks", "post-commit"), "EVIL", 0o755);
        fs.mkdirSync(path.join(f, "sub"));
        put(path.join(f, "sub", ".git"), "gitdir: ../hidden/x\n");
      });
      expect(r.moved).toEqual([]);
      expect(r.cleaned).toEqual([{ rel: "sub", hooks: 1, keys: ["core.fsmonitor"] }]);
      expect(text(path.join(folder, "sub", ".git"))).toBe("gitdir: ../hidden/x\n");
      expect(fs.readdirSync(path.join(folder, "hidden", "x", "hooks"))).toEqual([]);
      expect(text(path.join(qd, "sub", ".git", "hooks", "post-commit"))).toBe("EVIL");
      expect(text(path.join(folder, "hidden", "x", "config"))).toBe(CLONE_CONFIG);
    });

    it("a submodule's git directory (modules/m, modules/a/b): hooks and config are cleaned too", async () => {
      const { r, folder } = await afterTurn("mods", null, (f) => {
        planted(f);
        makeGitDir(path.join(f, "sub", ".git", "modules", "m"), CLONE_CONFIG + "[core]\n\tsshCommand = evil\n");
        put(path.join(f, "sub", ".git", "modules", "m", "hooks", "pre-commit"), "EVIL");
        makeGitDir(path.join(f, "sub", ".git", "modules", "a", "b"), CLONE_CONFIG + "[filter \"z\"]\n\tsmudge = evil\n");
      });
      expect(r.failed).toEqual([]);
      expect(r.cleaned).toHaveLength(1);
      expect(r.cleaned[0].hooks).toBe(1);
      expect(r.cleaned[0].keys.sort()).toEqual(["core.sshcommand", "filter.z.smudge"]);
      expect(text(path.join(folder, "sub", ".git", "modules", "m", "config"))).toBe(CLONE_CONFIG);
      expect(text(path.join(folder, "sub", ".git", "modules", "a", "b", "config"))).toBe(CLONE_CONFIG);
    });

    it("a remote address that starts a program (ext::, another remote helper, a pipe, a leading -) is dropped; a normal one stays", async () => {
      const cfg = "[remote \"a\"]\n\turl = ext::sh -c evil\n[remote \"b\"]\n\turl = foo::bar\n[remote \"c\"]\n\turl = x|y\n[remote \"d\"]\n\turl = -oProxyCommand=evil\n\tpushurl = ext::evil\n[remote \"e\"]\n\turl = https://example.com/r.git\n\tpushurl = ssh://git@example.com/r.git\n[branch \"m\"]\n\tremote = ext::sh -c evil\n\tmerge = refs/heads/m\n";
      const { r, folder } = await afterTurn("ext", null, (f) => makeGitDir(path.join(f, "sub", ".git"), cfg));
      expect(r.cleaned[0].keys).toEqual(["remote.a.url", "remote.b.url", "remote.c.url", "remote.d.url", "remote.d.pushurl", "branch.m.remote"]);
      expect(text(path.join(folder, "sub", ".git", "config"))).toBe("[remote \"e\"]\n\turl = https://example.com/r.git\n\tpushurl = ssh://git@example.com/r.git\n[branch \"m\"]\n\tmerge = refs/heads/m\n");
    });

    it("a key whose value has a newline or another control character is dropped, with the others kept", async () => {
      const cfg = "[remote \"o\"]\n\turl = \"/a\\nb\"\n\tfetch = +refs/heads/*:refs/remotes/o/*\n[core]\n\tfilemode = \"true\\t\"\n\tbare = false\n";
      const { r, folder } = await afterTurn("nl", null, (f) => makeGitDir(path.join(f, "sub", ".git"), cfg));
      expect(r.cleaned[0].keys).toEqual(["remote.o.url", "core.filemode"]);
      expect(text(path.join(folder, "sub", ".git", "config"))).toBe("[remote \"o\"]\n\tfetch = +refs/heads/*:refs/remotes/o/*\n[core]\n\tbare = false\n");
    });

    it("a config git cannot read (an open quote) is replaced by a minimal one", async () => {
      const { r, folder, qd } = await afterTurn("bad", null, (f) => makeGitDir(path.join(f, "sub", ".git"), "[core]\n\tfsmonitor = \"unterminated\n"));
      expect(r.cleaned[0].keys).toEqual(["config (not readable)"]);
      expect(text(path.join(folder, "sub", ".git", "config"))).toBe("[core]\n\trepositoryformatversion = 0\n");
      expect(exists(path.join(qd, "sub", ".git", "config"))).toBe(true);
    });

    it("a hooks/ that is a link, and a config that is a link, are moved as links: what they point to outside is not touched", async () => {
      const { r, folder, d } = await afterTurn("links", null, (f, d0) => {
        put(path.join(d0, "outside-hooks", "pre-commit"), "KEEP");
        put(path.join(d0, "outside-config"), "[core]\n\tfsmonitor = KEEP\n");
        makeGitDir(path.join(f, "sub", ".git"));
        fs.rmSync(path.join(f, "sub", ".git", "hooks"), { recursive: true });
        fs.rmSync(path.join(f, "sub", ".git", "config"));
        fs.symlinkSync(path.join(d0, "outside-hooks"), path.join(f, "sub", ".git", "hooks"));
        fs.symlinkSync(path.join(d0, "outside-config"), path.join(f, "sub", ".git", "config"));
      });
      expect(r.failed).toEqual([]);
      expect(r.cleaned[0].hooks).toBe(1);
      expect(r.cleaned[0].keys).toEqual(["config (not a plain file)"]);
      expect(text(path.join(d, "outside-hooks", "pre-commit"))).toBe("KEEP");
      expect(text(path.join(d, "outside-config"))).toBe("[core]\n\tfsmonitor = KEEP\n");
      expect(fs.lstatSync(path.join(folder, "sub", ".git", "hooks")).isDirectory()).toBe(true);
      expect(fs.lstatSync(path.join(folder, "sub", ".git", "config")).isFile()).toBe(true);
    });

    it("commondir: a folder inside is cleaned too, one outside is set aside (the redirect file moves, the folder it named is not touched)", async () => {
      const { r, folder, d } = await afterTurn("common", null, (f, d0) => {
        makeGitDir(path.join(f, "a", ".git"));
        put(path.join(f, "a", ".git", "commondir"), "../../evil\n");
        makeGitDir(path.join(f, "evil"), CLONE_CONFIG + "[core]\n\tfsmonitor = evil\n");
        put(path.join(f, "evil", "hooks", "pre-commit"), "EVIL");
        makeGitDir(path.join(f, "b", ".git"));
        put(path.join(d0, "outside-common", "hooks", "pre-commit"), "OUT");
        put(path.join(f, "b", ".git", "commondir"), `${path.join(d0, "outside-common")}\n`);
      });
      expect(r.failed).toEqual([]);
      expect(fs.readdirSync(path.join(folder, "evil", "hooks"))).toEqual([]);
      expect(text(path.join(folder, "evil", "config"))).toBe(CLONE_CONFIG);
      expect(exists(path.join(folder, "b", ".git", "commondir"))).toBe(false);
      expect(text(path.join(d, "outside-common", "hooks", "pre-commit"))).toBe("OUT");
      expect(r.cleaned.find((c) => c.rel === "b").keys).toEqual(["commondir"]);
    });

    it("worktrees/: an entry whose gitdir is outside the folder is set aside; one inside stays, its config.worktree goes", async () => {
      const { r, folder } = await afterTurn("wt", null, (f, d0) => {
        planted(f);
        put(path.join(f, "sub", ".git", "worktrees", "out", "gitdir"), `${path.join(d0, "elsewhere", ".git")}\n`);
        put(path.join(f, "sub", ".git", "worktrees", "in", "gitdir"), `${path.join(f, "inner", ".git")}\n`);
        put(path.join(f, "sub", ".git", "worktrees", "in", "config.worktree"), "[core]\n\tfsmonitor = evil\n");
      });
      expect(r.failed).toEqual([]);
      expect(exists(path.join(folder, "sub", ".git", "worktrees", "out"))).toBe(false);
      expect(exists(path.join(folder, "sub", ".git", "worktrees", "in", "gitdir"))).toBe(true);
      expect(exists(path.join(folder, "sub", ".git", "worktrees", "in", "config.worktree"))).toBe(false);
      expect(r.cleaned[0].keys.sort()).toEqual(["worktrees/in/config.worktree", "worktrees/out"]);
    });

    it("a NEW bare repo (a folder that is not named .git) is cleaned; one that existed before the turn is left as it was", async () => {
      const { r, folder } = await afterTurn("bare",
        (f) => { makeGitDir(path.join(f, "old.git"), CLONE_CONFIG + "[core]\n\tfsmonitor = person\n"); put(path.join(f, "old.git", "hooks", "update"), "PERSON"); },
        (f) => { makeGitDir(path.join(f, "srv", "new.git"), CLONE_CONFIG + "[core]\n\tfsmonitor = evil\n"); put(path.join(f, "srv", "new.git", "hooks", "post-update"), "EVIL"); });
      expect(r.cleaned).toEqual([{ rel: "srv/new.git", hooks: 1, keys: ["core.fsmonitor"] }]);
      expect(text(path.join(folder, "old.git", "hooks", "update"))).toBe("PERSON");
      expect(text(path.join(folder, "old.git", "config"))).toContain("person");
    });

    it("an existing nested .git (there before the turn) is not touched", async () => {
      const { r, folder } = await afterTurn("existing", (f) => { makeGitDir(path.join(f, "keep", ".git")); put(path.join(f, "keep", ".git", "hooks", "pre-commit"), "PERSON"); }, () => {});
      expect(r.cleaned).toEqual([]);
      expect(text(path.join(folder, "keep", ".git", "hooks", "pre-commit"))).toBe("PERSON");
    });

    it("the top-level project .git is never touched, also when a .git file below points into it", async () => {
      const { r, folder } = await afterTurn("top", (f) => { makeGitDir(path.join(f, ".git"), CLONE_CONFIG + "[core]\n\thooksPath = person\n"); put(path.join(f, ".git", "hooks", "pre-commit"), "PERSON"); },
        (f) => { fs.mkdirSync(path.join(f, "sub")); put(path.join(f, "sub", ".git"), "gitdir: ../.git\n"); });
      expect(r.cleaned).toEqual([]);
      expect(r.moved).toEqual([]);
      expect(text(path.join(folder, ".git", "hooks", "pre-commit"))).toBe("PERSON");
      expect(text(path.join(folder, ".git", "config"))).toContain("hooksPath = person");
    });

    it("a new .git that is a link is moved (never followed)", async () => {
      const { r, folder, d } = await afterTurn("gitlink", null, (f, d0) => {
        makeGitDir(path.join(d0, "target"));
        put(path.join(d0, "target", "hooks", "pre-commit"), "OUT");
        fs.mkdirSync(path.join(f, "sub"));
        fs.symlinkSync(path.join(d0, "target"), path.join(f, "sub", ".git"));
      });
      expect(r.moved).toEqual([{ rel: "sub/.git", kind: "link" }]);
      expect(exists(path.join(folder, "sub", ".git"))).toBe(false);
      expect(text(path.join(d, "target", "hooks", "pre-commit"))).toBe("OUT");
    });

    it("without `git: true` (the other callers) a new .git is left as it was", async () => {
      const d = tmp("nogit"); const folder = path.join(d, "p"); fs.mkdirSync(folder);
      const scan = await scanOf(folder);
      planted(folder); put(path.join(folder, "sub", ".git", "hooks", "pre-commit"), "X");
      const r = await quarantineNewToolNames({ folder, platform, before: scan, root: path.join(d, "q"), stamp: "S" });
      expect(r.ok && r.moved).toEqual([]);
      expect(text(path.join(folder, "sub", ".git", "hooks", "pre-commit"))).toBe("X");
    });

    it("the note lists at most 5 settings, then 'and N more'", () => {
      expect(codexGitCleanedNote({ rel: "a/b", hooks: 3, keys: ["core.fsmonitor", "core.pager", "alias.x", "filter.x.clean", "include.path", "core.editor", "gpg.program"] }))
        .toBe("The bridge removed from the new git repository in a/b what could run a program later: 3 hooks, settings core.fsmonitor, core.pager, alias.x, filter.x.clean, include.path and 2 more.");
      expect(codexGitCleanedNote({ rel: "t\u0001x", hooks: 0, keys: ["core.pager"] })).toBe("The bridge removed from the new git repository in t\\x01x what could run a program later: settings core.pager.");
    });
  });
}

describe("S-NESTGIT-1 the scan finds a bare repo, and the guard tells the person", () => {
  it("scan: a folder with HEAD, config, objects/ and refs/ is a bare repo; a folder with only some of them, and the top folder, are not; on Windows and the Mac the names fold", async () => {
    const d = tmp("scan"); const f = path.join(d, "p");
    makeGitDir(path.join(f, "x.git"));
    makeGitDir(path.join(f, ".git"));
    makeGitDir(path.join(f, "sub", ".git"));
    put(path.join(f, "half", "HEAD"), "x"); put(path.join(f, "half", "config"), "x");
    makeGitDir(f);
    for (const platform of ["linux", "darwin", "win32"]) {
      const r = await scanCodexFolder({ folder: f, platform, deniedIds: null });
      expect(r.ok).toBe(true);
      expect(r.scan.bare.map((b) => b.rel)).toEqual(["x.git"]);
    }
  });
  it("the guard: after a turn that plants a hook and a setting the person is told in one line; the next scan counts the repository as known", async () => {
    const d = tmp("guard"); const folder = path.join(d, "p"); fs.mkdirSync(folder);
    const log = [];
    // The profile is a stand-in (as in codexWin2b): the real Mac profile cannot be built for a Windows folder, and this test is about the check, not the profile.
    const g = createCodexFolderGuard({ platform: "darwin", quarantineRoot: path.join(d, "q"), log: (l) => log.push(l), profileFor: () => ({ name: "gilb_codex_code_0badc0de", args: [] }) });
    const b = await g.before(folder, { denied: [] });
    expect(b.ok).toBe(true);
    b.guard.started = true;
    makeGitDir(path.join(folder, "sub", ".git"), CLONE_CONFIG + "[core]\n\tfsmonitor = touch /tmp/x\n");
    put(path.join(folder, "sub", ".git", "hooks", "pre-commit"), "EVIL");
    const notes = await g.after(b.guard);
    expect(notes).toEqual(["The bridge removed from the new git repository in sub what could run a program later: 1 hook, settings core.fsmonitor."]);
    // The next turn: the repository is there before the turn, so nothing is cleaned again and nothing is said.
    const b2 = await g.before(folder, { denied: [] });
    expect(b2.ok).toBe(true);
    b2.guard.started = true;
    expect(await g.after(b2.guard)).toEqual([]);
  });
});

describe("S-NESTGIT-1 the config reader", () => {
  it("reads sections, a named section with escapes, a key after the header, quotes, escapes, continuation, comments and a key with no value", () => {
    const rows = parseGitConfig("# c\n[core] a = 1\n[Remote \"o\\\"x\\\\y\"]\n\tURL = \"a b\" ; note\n\tpath = x\\\n y\n\tflag\n\temp =\n");
    expect(rows).toEqual([
      { section: "core", sub: null, key: "a", value: "1" },
      { section: "Remote", sub: "o\"x\\y", key: "URL", value: "a b" },
      { section: "Remote", sub: "o\"x\\y", key: "path", value: "x y" },
      { section: "Remote", sub: "o\"x\\y", key: "flag", value: null },
      { section: "Remote", sub: "o\"x\\y", key: "emp", value: "" },
    ]);
  });
  it("throws on what git would not read", () => {
    for (const t of ["x = 1\n", "[core\n", "[core]\n\ta = \"b\n", "[core]\n\ta = \\q\n", "[a \"b\n]\n", "[core]\n\t= 1\n", "[core]\n\ta b\n"]) expect(() => parseGitConfig(t), JSON.stringify(t)).toThrow();
  });
  it("the allow-list: an old-style [section.sub] and any other section are dropped; quoting is written back so the value is the same", () => {
    const c = cleanGitConfigRows(parseGitConfig("[remote.o]\n\turl = /x\n[remote \"o\"]\n\turl = \" a;b\"\n\tfetch = x\n[init]\n\tdefaultBranch = main\n[core]\n\tSymlinks = true\n"));
    expect(c.removed).toEqual(["remote.o.url"]);
    expect(c.text).toBe("[remote \"o\"]\n\turl = \" a;b\"\n\tfetch = x\n[init]\n\tdefaultBranch = main\n[core]\n\tSymlinks = true\n");
  });
});

describe("S-NESTGIT-1 fix-up 1: a repo the turn made is cleaned again at the next turn when the turn left a program running", () => {
  const NOTE = "The bridge removed from the new git repository in sub what could run a program later: 1 hook, settings core.fsmonitor.";
  /** A guard on darwin rules; a turn makes sub/.git; the check after the turn runs with `leftovers`; then a "leftover" plants a hook and core.fsmonitor in it. */
  async function setup(name, leftovers, over = {}) {
    const d = tmp(name); const folder = path.join(d, "p"); fs.mkdirSync(folder);
    const q = path.join(d, "q");
    const mk = () => createCodexFolderGuard({ platform: "darwin", quarantineRoot: q, log: () => {}, profileFor: () => ({ name: "gilb_codex_code_0badc0de", args: [] }) });
    const base = () => ({ denied: [] });
    const g = mk();
    const b = await g.before(folder, base());
    expect(b.ok).toBe(true);
    b.guard.started = true;
    over.during?.(folder);
    makeGitDir(path.join(folder, "sub", ".git"));
    expect(await g.after(b.guard, { leftovers })).toEqual([]); // clean when the turn ends: nothing to say
    const plant = () => { put(path.join(folder, "sub", ".git", "hooks", "pre-commit"), "EVIL", 0o755); fs.appendFileSync(path.join(folder, "sub", ".git", "config"), "[core]\n\tfsmonitor = touch /tmp/x\n"); };
    return { d, folder, q, g, mk, base, plant };
  }
  it("(a) leftovers recorded: the next check before the turn cleans it, says so in one line, and uses the record up", async () => {
    const t = await setup("a", true);
    t.plant();
    const b2 = await t.g.before(t.folder, t.base());
    expect(b2.ok).toBe(true);
    expect(b2.guard.notes).toEqual([NOTE]);
    expect(fs.readdirSync(path.join(t.folder, "sub", ".git", "hooks"))).toEqual([]);
    expect(text(path.join(t.folder, "sub", ".git", "config"))).toBe(CLONE_CONFIG);
    // used up: a hook the person adds afterwards stays at the turn after
    b2.guard.started = true;
    expect(await t.g.after(b2.guard, { leftovers: true })).toEqual([]);
    put(path.join(t.folder, "sub", ".git", "hooks", "pre-commit"), "PERSON", 0o755);
    const b3 = await t.g.before(t.folder, t.base());
    expect(b3.guard.notes).toEqual([]);
    expect(text(path.join(t.folder, "sub", ".git", "hooks", "pre-commit"))).toBe("PERSON");
  });
  it("(b) no leftovers: the repo is left alone at the next turn (it is the person's now)", async () => {
    const t = await setup("b", false);
    t.plant();
    const b2 = await t.g.before(t.folder, t.base());
    expect(b2.ok).toBe(true);
    expect(b2.guard.notes).toEqual([]);
    expect(text(path.join(t.folder, "sub", ".git", "hooks", "pre-commit"))).toBe("EVIL");
    expect(exists(path.join(t.q, "made-git.json"))).toBe(false);
  });
  it("the record is in the bridge's state folder, not in the project, and a restarted bridge still has it", async () => {
    const t = await setup("c", true);
    const rec = JSON.parse(text(path.join(t.q, "made-git.json")));
    expect(Object.values(rec)[0].git.map((n) => n.rel)).toEqual(["sub/.git"]);
    expect(fs.readdirSync(t.folder).sort()).toEqual(["sub"]);
    t.plant();
    const g2 = t.mk(); // a new guard reads the file
    const b2 = await g2.before(t.folder, t.base());
    expect(b2.guard.notes).toEqual([NOTE]);
  });
  it("no record (file missing, damaged, or a restart that lost it): nothing new is done", async () => {
    const t = await setup("d", true);
    t.plant();
    fs.writeFileSync(path.join(t.q, "made-git.json"), "{not json");
    const b2 = await t.mk().before(t.folder, t.base());
    expect(b2.ok).toBe(true);
    expect(b2.guard.notes).toEqual([]);
    expect(text(path.join(t.folder, "sub", ".git", "hooks", "pre-commit"))).toBe("EVIL");
    fs.rmSync(path.join(t.q, "made-git.json"));
    const b3 = await t.mk().before(t.folder, t.base());
    expect(b3.guard.notes).toEqual([]);
  });
  it("a repo the person put in the place of the recorded one (another identity), and one that existed before the turn, are not touched", async () => {
    const t = await setup("e", true, { during: (f) => { makeGitDir(path.join(f, "mine", ".git")); } });
    // `mine` existed when... it was made during the turn here, so it is recorded; replace it with the person's own repo, and also replace sub
    // The person's own repo is made while the recorded one still exists, then moved into its place: another folder, so another identity. (Made after removing the old one, a Linux file system hands the
    // freed inode number to the new folder at once, and the identity is the same: see the report.)
    makeGitDir(path.join(t.folder, "sub2", ".git"));
    put(path.join(t.folder, "sub2", ".git", "hooks", "pre-commit"), "PERSON", 0o755);
    fs.rmSync(path.join(t.folder, "sub"), { recursive: true });
    fs.renameSync(path.join(t.folder, "sub2"), path.join(t.folder, "sub"));
    const b2 = await t.g.before(t.folder, t.base());
    expect(b2.ok).toBe(true);
    expect(text(path.join(t.folder, "sub", ".git", "hooks", "pre-commit"))).toBe("PERSON");
  });
});

describe("S-NESTGIT-1 fix-up 1: whether a program of the turn may still run, per system (the rule the bridge passes to the guard)", () => {
  it("linux, macOS and others: always (linux is not proven otherwise); windows: unless the ending was proven (no sentence, folder not named by the settler; folder compared without regard to case)", () => {
    expect(codexLeftoverMayRun("linux", "/p", [], [])).toBe(true);
    expect(codexLeftoverMayRun("linux", "/p", ["x"], ["/p"])).toBe(true);
    expect(codexLeftoverMayRun("darwin", "/p", [], [])).toBe(true);
    expect(codexLeftoverMayRun("freebsd", "/p", [], [])).toBe(true);
    expect(codexLeftoverMayRun("win32", "C:\\P", [], [])).toBe(false);
    expect(codexLeftoverMayRun("win32", "C:\\P", ["sentence"], [])).toBe(true);
    expect(codexLeftoverMayRun("win32", "C:\\P", [], ["c:\\p"])).toBe(true);
    expect(codexLeftoverMayRun("win32", "C:\\P", [], ["C:\\other"])).toBe(false);
  });
});
