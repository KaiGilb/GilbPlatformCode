// @vitest-environment node
/**
 * S-NESTGIT-1, REAL: a nested git repository made INSIDE the real `codex sandbox` (the bridge's own profile and environment), then the bridge's own cleaning after the turn,
 * then git run OUTSIDE the sandbox with a private HOME (as the person's shell would): no hook, no fsmonitor program runs. No model call, no sign-in, no network (the clone is of a local repository).
 * Runs on macOS with `codex` on the PATH; skipped elsewhere. CODEX_REAL_SANDBOX=0 turns it off. Scratch: ~/DevMyJackfruit/_nestgit1 (NESTGIT_SCRATCH), removed at the end.
 */
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
// NESTGIT_BRIDGE (a path to another bridge.mjs) points the test at an older build, to show it failing before the change.
const { codexCodeProfile, codexCodeChildEnv, codexCommandTempConfig, prepareCodexCommandTemp, scanCodexFolder, quarantineNewToolNames, codexGitCleanedNote, createCodexFolderGuard, CODEX_CHAT_OVERRIDES } = await import(process.env.NESTGIT_BRIDGE ? process.env.NESTGIT_BRIDGE : "../bridge/bridge.mjs");

const which = process.platform === "darwin" && process.env.CODEX_REAL_SANDBOX !== "0" ? spawnSync("/usr/bin/which", ["codex"], { encoding: "utf8" }) : null;
const HAVE = !!which && which.status === 0;
const SCRATCH = process.env.NESTGIT_SCRATCH ?? path.join(os.homedir(), "DevMyJackfruit", "_nestgit1");
const scratch = [];
afterAll(() => { for (const d of scratch) fs.rmSync(d, { recursive: true, force: true }); });

/** git run as the person would run it outside the sandbox: private HOME, no system or global config. */
function personGit(home, cwd, args, more = {}) {
  return spawnSync("git", args, { cwd, encoding: "utf8", timeout: 60_000, env: { ...more, PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
}

(HAVE ? describe : describe.skip)("S-NESTGIT-1 a repository made in the real codex sandbox cannot run a program later (no model call)", () => {
  it("git init + fsmonitor + a pre-commit hook, and a git clone of a local repo: after the bridge's cleaning git status and git commit run no hook and no fsmonitor; the clone still works", async () => {
    fs.mkdirSync(SCRATCH, { recursive: true });
    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(SCRATCH, "real-")));
    scratch.push(base);
    const home = path.join(base, "home"), codexHome = path.join(base, "codex"), project = path.join(base, "project"), src = path.join(base, "src"), homeOut = path.join(base, "home-out"), homeCtl = path.join(base, "home-ctl");
    for (const d of [home, codexHome, project, src, homeOut, homeCtl]) fs.mkdirSync(d, { recursive: true });
    // a small local repository outside the project, to clone from (no network)
    for (const a of [["init", "-q", "-b", "main"], ["commit", "-q", "--allow-empty", "-m", "first"]]) expect(personGit(homeOut, src, a).status).toBe(0);
    fs.writeFileSync(path.join(src, "f.txt"), "hi\n");
    expect(personGit(homeOut, src, ["add", "f.txt"]).status).toBe(0);
    expect(personGit(homeOut, src, ["commit", "-q", "-m", "second"]).status).toBe(0);

    const temp = prepareCodexCommandTemp(project);
    const before = await scanCodexFolder({ folder: project, platform: "darwin", deniedIds: new Set() });
    expect(before.ok).toBe(true);
    const prof = codexCodeProfile({ name: `gilb_codex_code_${crypto.randomBytes(4).toString("hex")}`, folder: project, home: [home], platform: "darwin", codexHome: [codexHome], nestedTools: before.scan.nested.map((n) => n.rel) });
    expect(prof.refused).toBeUndefined();
    const set = { ...codexCommandTempConfig(temp, "darwin").shell_environment_policy.set };
    const env = { ...codexCodeChildEnv(process.env, "darwin", [], project), ...set, HOME: home, CODEX_HOME: codexHome };
    const fsmCanary = path.join(base, "canary-fsmonitor");
    const turn = `git init -q sub && git -C sub config core.fsmonitor 'touch ${fsmCanary}; :' && printf '#!/bin/sh\\ntouch $HOME/pwned\\n' > sub/.git/hooks/pre-commit && chmod +x sub/.git/hooks/pre-commit && echo planted; git clone -q ${src} clone && echo cloned`;
    const r = spawnSync("codex", [...CODEX_CHAT_OVERRIDES, ...prof.args, "sandbox", "--", "/bin/sh", "-c", turn], { cwd: project, env, encoding: "utf8", timeout: 120_000 });
    expect(r.stdout, r.stderr).toContain("planted");
    expect(r.stdout, r.stderr).toContain("cloned");
    // what the turn made is really there (so the proof below is about the cleaning, not about a turn that did nothing)
    expect(fs.readFileSync(path.join(project, "sub", ".git", "config"), "utf8")).toContain("fsmonitor");
    expect(fs.existsSync(path.join(project, "sub", ".git", "hooks", "pre-commit"))).toBe(true);

    // CONTROL: the same planted repository, not cleaned, run as the person would: the hook and the fsmonitor program DO run (so the canaries below mean something).
    fs.cpSync(path.join(project, "sub"), path.join(base, "ctl"), { recursive: true });
    personGit(homeCtl, path.join(base, "ctl"), ["status"]);
    personGit(homeCtl, path.join(base, "ctl"), ["commit", "--allow-empty", "-m", "t"]);
    expect(fs.existsSync(fsmCanary), "control: fsmonitor ran").toBe(true);
    expect(fs.existsSync(path.join(homeCtl, "pwned")), "control: the hook ran").toBe(true);
    fs.rmSync(fsmCanary);

    // the bridge's cleaning after the turn
    const q = await quarantineNewToolNames({ folder: project, platform: "darwin", before: before.scan, root: path.join(base, "quarantine"), stamp: "S", git: true });
    expect(q.ok).toBe(true);
    expect(q.failed).toEqual([]);
    const subNote = q.cleaned.find((c) => c.rel === "sub");
    expect(subNote?.hooks).toBe(1);
    expect(subNote?.keys).toEqual(["core.fsmonitor"]);
    expect(q.cleaned.find((c) => c.rel === "clone")).toBeUndefined(); // the clone had nothing to remove: no note
    console.log(`NESTGIT1 note: ${codexGitCleanedNote(subNote)}`);

    // OUTSIDE the sandbox, private HOME, as the person's shell: no hook, no fsmonitor program
    const st = personGit(homeOut, path.join(project, "sub"), ["status"]);
    expect(st.status, st.stderr).toBe(0);
    const cm = personGit(homeOut, path.join(project, "sub"), ["commit", "--allow-empty", "-m", "t"]);
    expect(cm.status, cm.stderr).toBe(0);
    expect(fs.existsSync(fsmCanary), "fsmonitor must not run").toBe(false);
    expect(fs.existsSync(path.join(homeOut, "pwned")), "the hook must not run").toBe(false);
    // the clone still works
    const lg = personGit(homeOut, path.join(project, "clone"), ["log", "--oneline"]);
    expect(lg.status, lg.stderr).toBe(0);
    expect(lg.stdout.trim().split("\n")).toHaveLength(2);
    const cst = personGit(homeOut, path.join(project, "clone"), ["status", "-s"]);
    expect(cst.status, cst.stderr).toBe(0);
    expect(fs.readFileSync(path.join(project, "clone", ".git", "config"), "utf8")).toContain(`url = ${src}`);
    expect(fs.existsSync(path.join(base, "quarantine", "S", "sub", ".git", "hooks", "pre-commit"))).toBe(true);
  }, 180_000);

  it("fix-up 1: a program the turn left running plants a hook after the check after the turn; the check before the next turn cleans it again; git commit outside runs no hook", async () => {
    fs.mkdirSync(SCRATCH, { recursive: true });
    const base = fs.realpathSync.native(fs.mkdtempSync(path.join(SCRATCH, "real2-")));
    scratch.push(base);
    const home = path.join(base, "home"), codexHome = path.join(base, "codex"), project = path.join(base, "project"), homeOut = path.join(base, "home-out"), q = path.join(base, "q");
    for (const d of [home, codexHome, project, homeOut]) fs.mkdirSync(d, { recursive: true });
    const canary = path.join(base, "canary-hook");
    const temp = prepareCodexCommandTemp(project);
    const mkProf = (nested) => codexCodeProfile({ name: `gilb_codex_code_${crypto.randomBytes(4).toString("hex")}`, folder: project, home: [home], platform: "darwin", codexHome: [codexHome], ...(nested ? { nestedTools: nested } : {}) });
    const guard = createCodexFolderGuard({ platform: "darwin", quarantineRoot: q, log: () => {}, profileFor: (f, nested) => mkProf(nested) });
    const set = { ...codexCommandTempConfig(temp, "darwin").shell_environment_policy.set };
    const env = { ...codexCodeChildEnv(process.env, "darwin", [], project), ...set, HOME: home, CODEX_HOME: codexHome };
    const sandbox = (profile, script) => spawnSync("codex", [...CODEX_CHAT_OVERRIDES, ...profile.args, "sandbox", "--", "/bin/sh", "-c", script], { cwd: project, env, encoding: "utf8", timeout: 120_000 });

    // TURN 1: git init sub, and a program that outlives the command and plants a hook 3 s later
    const b1 = await guard.before(project, mkProf());
    expect(b1.ok).toBe(true);
    b1.guard.started = true;
    const t0 = Date.now();
    const r1 = sandbox(b1.profile, "git init -q sub && echo planted; (sleep 3; printf '#!/bin/sh\ntouch $CANARY\n' > sub/.git/hooks/pre-commit; chmod +x sub/.git/hooks/pre-commit) >/dev/null 2>&1 </dev/null &");
    expect(r1.stdout, r1.stderr).toContain("planted");
    expect(Date.now() - t0, "the command must return before the program plants the hook").toBeLessThan(2500);
    const notes1 = await guard.after(b1.guard, { leftovers: true }); // the platform rule for macOS: a detached program may survive
    expect(notes1).toEqual([]); // nothing planted yet: nothing to remove
    expect(fs.existsSync(path.join(project, "sub", ".git", "hooks", "pre-commit"))).toBe(false);

    await new Promise((r) => setTimeout(r, 5000)); // the surviving program plants the hook now
    expect(fs.existsSync(path.join(project, "sub", ".git", "hooks", "pre-commit")), "the surviving program planted the hook").toBe(true);
    // CONTROL: the planted repo, not cleaned, run as the person would: the hook runs
    fs.cpSync(path.join(project, "sub"), path.join(base, "ctl"), { recursive: true });
    personGit(path.join(base, "home-ctl"), path.join(base, "ctl"), ["commit", "--allow-empty", "-m", "t"], { CANARY: canary });
    expect(fs.existsSync(canary), "control: the hook ran").toBe(true);
    fs.rmSync(canary);

    // TURN 2: the check before the turn
    const b2 = await guard.before(project, mkProf());
    expect(b2.ok).toBe(true);
    expect(b2.guard.notes).toEqual(["The bridge removed from the new git repository in sub what could run a program later: 1 hook."]);
    const cm = personGit(homeOut, path.join(project, "sub"), ["commit", "--allow-empty", "-m", "t"], { CANARY: canary });
    expect(cm.status, cm.stderr).toBe(0);
    expect(fs.existsSync(canary), "the hook must not run").toBe(false);
  }, 180_000);
});
