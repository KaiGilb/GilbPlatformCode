// @vitest-environment node
/**
 * S-FREE-2, REAL: the environment of a Codex code turn's commands, run through the real `codex sandbox` command with the bridge's own profile and environment. No model call, no sign-in, no network.
 * Runs on macOS with `codex` on the PATH; skipped elsewhere. CODEX_REAL_SANDBOX=0 turns it off.
 * Proves: a zsh heredoc works with TMPPREFIX and fails without it, `mktemp "$TMPDIR/x.XXXXXX"` works, the cache and polling names are what the bridge set, and the private HOME holds nothing new afterwards.
 */
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { codexCodeProfile, codexCodeChildEnv, codexCommandTempConfig, prepareCodexCommandTemp, scanCodexFolder, CODEX_CHAT_OVERRIDES, CODEX_TOOL_CACHE_DIRS } from "../bridge/bridge.mjs";

const which = process.platform === "darwin" && process.env.CODEX_REAL_SANDBOX !== "0" ? spawnSync("/usr/bin/which", ["codex"], { encoding: "utf8" }) : null;
const HAVE = !!which && which.status === 0;
const scratch = [];
afterAll(() => { for (const d of scratch) fs.rmSync(d, { recursive: true, force: true }); });

async function run(script, { without = [] } = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "free2-")));
  scratch.push(base);
  const home = path.join(base, "home"), codexHome = path.join(base, "codex"), project = path.join(base, "project");
  for (const d of [home, codexHome, project]) fs.mkdirSync(d, { recursive: true });
  const temp = prepareCodexCommandTemp(project);
  const sc = await scanCodexFolder({ folder: project, platform: "darwin", deniedIds: new Set() });
  const prof = codexCodeProfile({ name: `gilb_codex_code_${crypto.randomBytes(4).toString("hex")}`, folder: project, home: [home], platform: "darwin", codexHome: [codexHome], nestedTools: sc.scan.nested.map((n) => n.rel) });
  expect(prof.refused).toBeUndefined();
  const set = { ...codexCommandTempConfig(temp, "darwin").shell_environment_policy.set };
  for (const n of without) delete set[n];
  const env = { ...codexCodeChildEnv(process.env, "darwin", [], project), ...set, HOME: home, CODEX_HOME: codexHome };
  const r = spawnSync("codex", [...CODEX_CHAT_OVERRIDES, ...prof.args, "sandbox", "--", "/bin/zsh", "-c", script], { cwd: project, env, encoding: "utf8", timeout: 120_000 });
  return { out: r.stdout ?? "", err: r.stderr ?? "", project, home, temp };
}

(HAVE ? describe : describe.skip)("S-FREE-2 the commands' environment through the real codex sandbox (no model call)", () => {
  it("A2/A3: a zsh heredoc works with TMPPREFIX and fails without it; mktemp with the $TMPDIR template works; a bare mktemp is still refused", async () => {
    const heredoc = "cat > made.txt <<X\nhi\nX\ncat made.txt";
    const ok = await run(heredoc);
    expect(ok.out).toContain("hi");
    expect(fs.readFileSync(path.join(ok.project, "made.txt"), "utf8")).toBe("hi\n");
    const bad = await run(heredoc, { without: ["TMPPREFIX"] });
    expect(bad.err).toContain("can't create temp file for here document");
    const mk = await run('f=$(mktemp "$TMPDIR/x.XXXXXX") && echo "made:$f" && rm "$f"; mktemp >/dev/null 2>&1 && echo bare-ok || echo bare-refused');
    expect(mk.out).toContain(`made:${mk.temp}/x.`);
    expect(mk.out).toContain("bare-refused");
  });
  it("A4/A7/A10: the cache and polling names are set to the project's .npm-cache, the home folder gets nothing, and TERM reaches the command", async () => {
    const r = await run("env | grep -E '^(PIP_CACHE_DIR|COREPACK_HOME|YARN_CACHE_FOLDER|pnpm_config_store_dir|pnpm_config_cache_dir|BUN_INSTALL_CACHE_DIR|GOCACHE|GOMODCACHE|DENO_DIR|CARGO_HOME|CHOKIDAR_USEPOLLING|WATCHPACK_POLLING|TERM)='");
    const got = Object.fromEntries(r.out.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    for (const [name, sub] of Object.entries(CODEX_TOOL_CACHE_DIRS)) expect(got[name], name).toBe(path.join(r.project, ".npm-cache", sub));
    expect(got.CHOKIDAR_USEPOLLING).toBe("1");
    expect(got.WATCHPACK_POLLING).toBe("true");
    if (process.env.TERM) expect(got.TERM).toBe(process.env.TERM);
    expect(fs.readdirSync(r.home)).toEqual([]);
  });
});
