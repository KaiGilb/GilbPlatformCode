// @vitest-environment node
/**
 * S-LIBUPDATE-1, REAL: the two lookup commands the library-update sentences name (curl | gzip | git get-tar-commit-id for Mac and Linux, the Node line for Windows), taken from the sentences themselves and run through the
 * real `codex sandbox` command with the bridge's own profile, its network rule and its environment. No model call and no sign-in, but it needs the network, so it runs only on macOS with `codex` on the PATH AND
 * CODEX_REAL_NET=1. Skipped otherwise. The Windows line is run here on macOS only: on Windows it is NOT VERIFIED.
 */
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { codexCodeProfile, codexCodeChildEnv, LIBRARY_UPDATE_SENTENCE, LIBRARY_UPDATE_SENTENCE_WINDOWS, codexCommandTempConfig, prepareCodexCommandTemp, scanCodexFolder, CODEX_CHAT_OVERRIDES } from "../bridge/bridge.mjs";

const which = process.platform === "darwin" && process.env.CODEX_REAL_NET === "1" ? spawnSync("/usr/bin/which", ["codex"], { encoding: "utf8" }) : null;
const HAVE = !!which && which.status === 0;
const scratch = [];
afterAll(() => { for (const d of scratch) fs.rmSync(d, { recursive: true, force: true }); });

async function run(script, { network = true } = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "libupd-")));
  scratch.push(base);
  const home = path.join(base, "home"), codexHome = path.join(base, "codex"), project = path.join(base, "project");
  for (const d of [home, codexHome, project]) fs.mkdirSync(d, { recursive: true });
  const temp = prepareCodexCommandTemp(project);
  const sc = await scanCodexFolder({ folder: project, platform: "darwin", deniedIds: new Set() });
  const prof = codexCodeProfile({ name: `gilb_codex_code_${crypto.randomBytes(4).toString("hex")}`, folder: project, home: [home], platform: "darwin", codexHome: [codexHome], nestedTools: sc.scan.nested.map((n) => n.rel) });
  expect(prof.refused).toBeUndefined();
  const set = { ...codexCommandTempConfig(temp, "darwin").shell_environment_policy.set };
  const env = { ...codexCodeChildEnv(process.env, "darwin", [], project), ...set, HOME: home, CODEX_HOME: codexHome };
  // The control run turns the profile's own network rule off, which shows that the rule is what lets the commands reach the host.
  const on = prof.args.filter((x) => x.includes(".network="));
  expect(on).toEqual([`permissions.${prof.name}.network={"enabled"=true}`]); // the bridge's own network rule: on, with no host list
  const args = network ? prof.args : prof.args.map((x) => (x === on[0] ? x.replace("=true}", "=false}") : x));
  const r = spawnSync("codex", [...CODEX_CHAT_OVERRIDES, ...args, "sandbox", "--", "/bin/zsh", "-c", script], { cwd: project, env, encoding: "utf8", timeout: 120_000 });
  return { out: r.stdout ?? "", err: r.stderr ?? "", status: r.status, project, home };
}

const commandIn = (sentence) => sentence.match(/Read the commit of main with: (.*) \(it prints/)[1].replace("<owner>/<repo>", "actions/checkout");
const outside = () => spawnSync("git", ["ls-remote", "https://github.com/actions/checkout", "main"], { encoding: "utf8", timeout: 60_000 }).stdout.split("\t")[0];
const show = (name, r) => console.log(name, "status", r.status, "out", JSON.stringify(r.out), "err", JSON.stringify(r.err.slice(0, 300)));
const untouched = (r) => {
  expect(fs.readdirSync(r.project).filter((n) => n !== ".npm-cache")).toEqual([]);
  expect(fs.readdirSync(r.home)).toEqual([]);
};

(HAVE ? describe : describe.skip)("S-LIBUPDATE-1 the read-only main lookup through the real codex sandbox (no model call, needs the network)", () => {
  for (const [name, sentence] of [["mac and linux", LIBRARY_UPDATE_SENTENCE], ["windows (run on macOS)", LIBRARY_UPDATE_SENTENCE_WINDOWS]]) {
    it(`${name}: the sentence's command prints the commit of main and writes nothing`, async () => {
      const want = outside();
      expect(want).toMatch(/^[0-9a-f]{40}$/);
      const r = await run(commandIn(sentence));
      show(name, r);
      expect(r.out.trim()).toBe(want);
      untouched(r);
    }, 180_000);
    it(`${name}: with the profile's network off the same command gets no commit`, async () => {
      const r = await run(commandIn(sentence), { network: false });
      show(`${name} (network off)`, r);
      expect(r.out).not.toMatch(/[0-9a-f]{40}/);
    }, 180_000);
  }
});
