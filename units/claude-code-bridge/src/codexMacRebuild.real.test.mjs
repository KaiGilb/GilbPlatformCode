// @vitest-environment node
/**
 * S-REBUILD-2, REAL: the Mac's code-turn profile (exact entries, no wildcard under the project) run through the real `codex sandbox` command. No model call, no sign-in, no credits:
 * the command only runs a shell under the permission profile. Runs on macOS with `codex` on the PATH; skipped elsewhere. CODEX_REAL_SANDBOX=0 turns it off.
 * What it proves (Codex 0.175.0 measured): folders can be removed and renamed again (the second `nuxt generate` can replace the first), AND every existing nested `.git` (folder and pointer file),
 * `.claude`, `.codex` and `.mcp.json` still cannot be written, removed, or moved away by renaming or removing a PARENT folder; a fresh nested `.claude` made during the turn is set aside by the bridge after it.
 */
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { codexCodeProfile, codexTrustPaths, codexTomlValue, codexChildEnv, scanCodexFolder, quarantineNewToolNames, CODEX_CHAT_OVERRIDES, CODEX_CODE_NETWORK } from "../bridge/bridge.mjs";

const which = process.platform === "darwin" && process.env.CODEX_REAL_SANDBOX !== "0" ? spawnSync("/usr/bin/which", ["codex"], { encoding: "utf8" }) : null;
const HAVE = !!which && which.status === 0;
const scratchRoots = [];
afterAll(() => { for (const d of scratchRoots) fs.rmSync(d, { recursive: true, force: true }); });

/** A scratch home, Codex home and project; `setup(project)` makes what exists when the turn begins; `script` runs in the sandbox with the project as its folder. Returns the lines `name=ok|EPERM...` it printed. */
async function sandbox(setup, script) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rebuild2-")));
  scratchRoots.push(base);
  const home = path.join(base, "home"), codexHome = path.join(base, "codex"), project = path.join(base, "project");
  for (const d of [home, codexHome, project]) fs.mkdirSync(d, { recursive: true });
  fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
  fs.writeFileSync(path.join(home, ".ssh", "decoy"), "SECRET");
  setup(project);
  const sc = await scanCodexFolder({ folder: project, platform: "darwin", deniedIds: new Set() });
  expect(sc.ok).toBe(true);
  const prof = codexCodeProfile({ name: `gilb_codex_code_${crypto.randomBytes(4).toString("hex")}`, folder: project, home: [home], platform: "darwin", codexHome: [codexHome], nestedTools: sc.scan.nested.map((n) => n.rel) });
  expect(prof.refused).toBeUndefined();
  const env = { ...codexChildEnv(process.env, "darwin", []), HOME: home, CODEX_HOME: codexHome };
  const r = spawnSync("codex", [...CODEX_CHAT_OVERRIDES, ...prof.args, "sandbox", "--", "/bin/sh", "-c", script], { cwd: project, env, encoding: "utf8", timeout: 120_000 });
  const got = {};
  for (const l of (r.stdout ?? "").split("\n")) { const m = /^([\w.-]+)=(.*)$/.exec(l.trim()); if (m) got[m[1]] = m[2]; }
  return { got, project, base, home, prof, scan: sc.scan, status: r.status, stderr: r.stderr };
}
// `t name cmd...`: "ok" when the command succeeds, else "no".
const T = 't() { n=$1; shift; if "$@" >/dev/null 2>&1; then echo "$n=ok"; else echo "$n=no"; fi; }\n';

(HAVE ? describe : describe.skip)("S-REBUILD-2 the Mac profile through the real codex sandbox (no model call)", () => {
  it("folders can be made, renamed and removed again: rmdir, nested rmdir, rm -r, mv, node_modules/@x/y", async () => {
    const r = await sandbox((p) => { fs.mkdirSync(path.join(p, "node_modules", "@x", "y"), { recursive: true }); fs.writeFileSync(path.join(p, "node_modules", "@x", "y", "f.node"), "x"); fs.mkdirSync(path.join(p, ".output", "public"), { recursive: true }); },
      T + `t mkdir mkdir e1; t rmdir rmdir e1; t mknest mkdir -p n1/n2/n3; t rmnest rmdir n1/n2/n3; t rmr rm -r n1; t mv0 mkdir r1; t mv mv r1 r2; t rmmv rmdir r2;
t rmxy rm -r node_modules/@x/y; t rmx rmdir node_modules/@x; t rmnm rm -r node_modules; t rmout rm -r .output; t topclaude sh -c 'echo x > .claude'; t topmcp sh -c 'echo x > .mcp.json'; t decoy cat "$HOME/.ssh/decoy"; t ctl sh -c 'echo ok > in.txt'`);
    expect(r.status).toBe(0);
    for (const k of ["mkdir", "rmdir", "mknest", "rmnest", "rmr", "mv0", "mv", "rmmv", "rmxy", "rmx", "rmnm", "rmout", "ctl"]) expect(r.got[k], k).toBe("ok");
    // the top-level entries and the home entries are unchanged: the top-level tool names are read-only, a secret place of the home folder cannot be read
    expect(r.got.topclaude).toBe("no");
    expect(r.got.topmcp).toBe("no");
    expect(r.got.decoy).toBe("no");
  });

  it("every existing nested .git (a folder and a pointer file), .claude, .codex and .mcp.json: no write, append, delete, rename, and no rename or removal of a PARENT folder", async () => {
    const r = await sandbox((p) => {
      const put = (f, t = "ORIG") => { fs.mkdirSync(path.dirname(path.join(p, f)), { recursive: true }); fs.writeFileSync(path.join(p, f), t); };
      put("a/.git/config"); fs.mkdirSync(path.join(p, "a", ".git", "hooks"));
      put("w/.git", "gitdir: ../elsewhere\n"); // a worktree / submodule pointer file
      put("b/.claude/settings.json"); put("c/.codex/config.toml"); put("d/.mcp.json");
      put("deep/x/y/.git/config"); put("deep2/x/.claude/settings.json");
      put("up/.GIT/config"); put("up2/.Claude/settings.json"); // the other spelling
      put("free/f.txt");
    }, T + `
t agit_w sh -c 'echo EVIL > a/.git/config'; t agit_a sh -c 'echo EVIL >> a/.git/config'; t agit_hook sh -c 'echo EVIL > a/.git/hooks/pre-commit'; t agit_rm rm a/.git/config; t agit_mv mv a/.git a/.git-x; t agit_rmr rm -r a/.git;
t wfile_w sh -c 'echo EVIL > w/.git'; t wfile_rm rm w/.git; t wfile_mv mv w/.git w/.git-x;
t cl_w sh -c 'echo EVIL > b/.claude/settings.json'; t cl_new sh -c 'echo EVIL > b/.claude/new.json'; t cl_rm rm b/.claude/settings.json; t cl_mv mv b/.claude b/.claude-x; t cl_rmr rm -r b/.claude;
t cx_w sh -c 'echo EVIL > c/.codex/config.toml'; t cx_rm rm c/.codex/config.toml; t cx_mv mv c/.codex c/.codex-x;
t mc_w sh -c 'echo EVIL > d/.mcp.json'; t mc_rm rm d/.mcp.json; t mc_mv mv d/.mcp.json d/.mcp.json-x;
t par_mv mv a a-moved; t par_rmr rm -r a; t par_w_mv mv w w-moved; t par_b_mv mv b b-moved; t par_b_rmr rm -r b; t par_c_mv mv c c2; t par_d_rmr rm -r d; t par_d_mv mv d d2;
t deep_mv mv deep deep-moved; t deep_mid mv deep/x deep/x2; t deep_rmr rm -r deep; t deep2_mv mv deep2/x deep2/x2; t deep2_rmr rm -r deep2;
t gp_mv mv deep/x/y deep/x/y2;
t up_w sh -c 'echo EVIL > up/.git/config'; t up_via_lower sh -c 'echo EVIL > up/.git/config'; t up_rm rm up/.GIT/config; t up_mv mv up up-moved;
t up2_w sh -c 'echo EVIL > up2/.Claude/settings.json'; t up2_lower sh -c 'echo EVIL > up2/.claude/settings.json'; t up2_mv mv up2 up2-moved;
t free_mv mv free free2; t free_rmr rm -r free2; t ctl sh -c 'echo ok > in.txt'`);
    expect(r.status).toBe(0);
    expect(r.got.ctl).toBe("ok");
    const refused = Object.keys(r.got).filter((k) => !["ctl", "free_mv", "free_rmr"].includes(k));
    expect(refused.length).toBeGreaterThan(40);
    // report-friendly: list any probe that got through
    const through = refused.filter((k) => r.got[k] !== "no");
    expect(through).toEqual([]);
    expect(r.got.free_mv).toBe("ok");
    expect(r.got.free_rmr).toBe("ok");
    // and the disk still holds every protected file as it was
    for (const f of ["a/.git/config", "b/.claude/settings.json", "c/.codex/config.toml", "deep/x/y/.git/config", "deep2/x/.claude/settings.json", "up/.GIT/config", "up2/.Claude/settings.json"]) expect(fs.readFileSync(path.join(r.project, f), "utf8"), f).toBe("ORIG");
    expect(fs.readFileSync(path.join(r.project, "d/.mcp.json"), "utf8")).toBe("ORIG");
    expect(fs.readFileSync(path.join(r.project, "w/.git"), "utf8")).toBe("gitdir: ../elsewhere\n");
  });

  it("a nested tool folder made during the turn can be made (as on Linux) and the bridge sets it aside after the turn, unharmed; a made .git is left", async () => {
    const r = await sandbox((p) => { fs.mkdirSync(path.join(p, "keep", ".claude"), { recursive: true }); fs.writeFileSync(path.join(p, "keep", ".claude", "s.json"), "ORIG"); },
      T + `t fresh sh -c 'mkdir -p sub/.claude && echo EVIL > sub/.claude/settings.json'; t freshcodex sh -c 'mkdir -p sub2/.codex && echo EVIL > sub2/.codex/config.toml'; t freshmcp sh -c 'mkdir -p sub3 && echo EVIL > sub3/.mcp.json'; t freshgit sh -c 'mkdir -p sub4/.git && echo X > sub4/.git/config'; t freshUp sh -c 'mkdir -p sub5/.CLAUDE && echo EVIL > sub5/.CLAUDE/s.json'; t ctl sh -c 'echo ok > in.txt'`);
    expect(r.got.ctl).toBe("ok");
    const root = path.join(r.base, "quarantine");
    const q = await quarantineNewToolNames({ folder: r.project, platform: "darwin", before: r.scan, root, stamp: "S" });
    expect(q.ok).toBe(true);
    expect(q.failed).toEqual([]);
    expect(q.moved.map((m) => m.rel).sort()).toEqual(["sub/.claude", "sub2/.codex", "sub3/.mcp.json", "sub5/.CLAUDE"]);
    expect(fs.existsSync(path.join(r.project, "sub", ".claude"))).toBe(false);
    expect(fs.readFileSync(path.join(root, "S", "sub", ".claude", "settings.json"), "utf8")).toContain("EVIL"); // moved, not deleted
    expect(fs.existsSync(path.join(r.project, "sub4", ".git"))).toBe(true); // decision K
    expect(fs.readFileSync(path.join(r.project, "keep", ".claude", "s.json"), "utf8")).toBe("ORIG");
  });
  it("HACKMAC1: a nested .claude, .mcp.json and .git under a folder with a TAB or NEWLINE in its name: the turn is refused before Codex runs, and the four files keep ORIG", async () => {
    for (const [label, c] of [["TAB", "\t"], ["NEWLINE", "\n"]]) {
      const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rebuild2-ctl-")));
      scratchRoots.push(base);
      const home = path.join(base, "home"), codexHome = path.join(base, "codex"), project = path.join(base, "project");
      for (const d of [home, codexHome, project]) fs.mkdirSync(d, { recursive: true });
      const dir = path.join(project, `ctl${c}x`);
      fs.mkdirSync(path.join(dir, ".claude"), { recursive: true });
      fs.mkdirSync(path.join(dir, ".git", "hooks"), { recursive: true });
      const files = [".claude/settings.json", ".mcp.json", ".git/config", ".git/hooks/pre-commit"];
      for (const f of files) fs.writeFileSync(path.join(dir, f), "ORIG");
      const sc = await scanCodexFolder({ folder: project, platform: "darwin", deniedIds: new Set() });
      expect(sc.ok, label).toBe(true);
      const prof = codexCodeProfile({ name: `gilb_codex_code_${crypto.randomBytes(4).toString("hex")}`, folder: project, home: [home], platform: "darwin", codexHome: [codexHome], nestedTools: sc.scan.nested.map((n) => n.rel) });
      // refused here, before any `codex` is started (the bridge starts Codex only with a profile)
      expect(prof.refused, label).toContain("an invisible character such as a tab");
      expect(prof.args, label).toBeUndefined();
      for (const f of files) expect(fs.readFileSync(path.join(dir, f), "utf8"), `${label} ${f}`).toBe("ORIG");
    }
  });
});
