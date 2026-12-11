// @vitest-environment node
/**
 * SEC2 (F2, F3, F8, F4): a Codex code turn cannot read what a Claude code turn may not, the folder is never trusted,
 * a notice that loosens a running turn stops it, and the person's saved always-allow rules are said once in the log.
 * The stand-in (fake-codex.mjs) behaves as the real Codex 0.174.0 to 0.177.1 did when measured without a sign-in
 * (a `sandbox` param cancels the profile; the reply carries activePermissionProfile; a trusted folder starts its own MCP command).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  createBridge,
  codeTurnSettings,
  credentialPlaces,
  codexCodeProfile,
  codexCodeThreadConfig,
  codexTrustPaths,
  codexTomlValue,
  codexSettingsChanged,
  codexLimitsOf,
  codexSavedAllowRules,
  codexProfileActive,
  CODEX_HOME_SECRET_NAMES,
  CODEX_PROFILE_FOLDER_MSG,
  CODEX_SETTINGS_CHANGED_MSG,
  CODEX_SAVED_RULES_NOTE,
  CODEX_CODE_SANDBOX_CONFIG,
  HELPERS,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";
const LIMITS = "The bridge stopped this turn: Codex did not start with only this chat's tools.";
const NAME = /^gilb_codex_code_[0-9a-f]{8}$/;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const real = (p) => fs.realpathSync.native(p);

let dir;
let bridge;
let base;
let secret;
let codexLog;
let lines;
let codeFolder;
const fakeKeep = (env) => Object.keys(env).filter((n) => n.startsWith("FAKE_CODEX_"));
const rows = () => (codexLog && fs.existsSync(codexLog) ? fs.readFileSync(codexLog, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const rpcs = (method) => rows().filter((r) => r.event === "rpc" && r.method === method);

async function startBridge(extra = {}) {
  dir = real(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-prof-")));
  codexLog = path.join(dir, "codex.log");
  lines = [];
  fs.mkdirSync(path.join(dir, "codex-home"));
  fs.mkdirSync(path.join(dir, "state"));
  fs.mkdirSync(path.join(dir, "MyCode"));
  fs.mkdirSync(path.join(dir, ".ssh"));
  codeFolder = real(path.join(dir, "MyCode"));
  const env = { ...process.env, FAKE_CODEX_LOG: codexLog, CODEX_HOME: path.join(dir, "codex-home"), ...(extra.env ?? {}) };
  extra.prepare?.(dir);
  if (extra.workspaceRel) codeFolder = real(path.join(dir, extra.workspaceRel));
  bridge = createBridge({
    port: 0, claudeBin: FAKE_CLAUDE, codexBin: FAKE_CODEX,
    workspace: codeFolder, stateDir: path.join(dir, "state"), codePlatform: "darwin", codeEnvExtraPrefixes: ["FAKE_"], sandboxWritableAreas: [],
    allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, log: (l) => lines.push(String(l)),
    platformOpts: { codexKeepEnv: fakeKeep(env) }, env,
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
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** One code turn at a time: the next one waits until every Codex child of the last is gone (else the bridge answers 429). */
const settle = async () => { for (let i = 0; i < 400 && rows().some((x) => x.event === "boot" && alive(x.pid)); i++) await delay(25); };
const code = async (extra = {}) => { await settle(); const r = await turn({ engine: "codex", mode: "code", prompt: "write it", ...extra }); return r; };
const notice = (patch) => `SETTINGSNOTICE:${Buffer.from(JSON.stringify(patch)).toString("base64")}`;

// ---------------------------------------------------------------- the pure profile
describe("SEC2 A: codexCodeProfile (pure)", () => {
  const mk = () => {
    const home = real(fs.mkdtempSync(path.join(os.tmpdir(), "prof-home-")));
    const folder = path.join(home, "Proj");
    fs.mkdirSync(folder);
    fs.mkdirSync(path.join(folder, "nested"));
    return { home, folder: real(folder) };
  };
  const input = (o) => ({ name: "gilb_codex_code_0badc0de", platform: "darwin", codexHome: path.join(o.home, ".codex"), ...o });

  it("reads everywhere, writes the project root, denies every Claude credential place, Codex's own sign-in and records, and names each existing .git read-only (no .git glob)", () => {
    const { home, folder } = mk();
    const p = codexCodeProfile(input({ home, folder, claudeConfigDir: path.join(home, "cc"), stateDeny: [path.join(home, "state"), path.join(home, "state", "store")], gitRoots: [folder, path.join(folder, "nested")] }));
    expect(p.refused).toBeUndefined();
    const fsT = p.filesystem;
    expect(fsT[":root"]).toBe("read");
    expect(fsT[":project_roots"]).toEqual({ ".": "write" });
    for (const c of credentialPlaces(home, "darwin", path.join(home, "cc"))) expect(fsT[c]).toBe("none");
    for (const n of CODEX_HOME_SECRET_NAMES) expect(fsT[path.join(home, ".codex", n)]).toBe("none");
    expect(CODEX_HOME_SECRET_NAMES).toEqual(["auth.json", "config.toml", "history.jsonl", "sessions", "log"]);
    expect(fsT[path.join(home, ".codex")]).toBeUndefined(); // not the whole CODEX_HOME: skills live there
    expect(fsT[path.join(home, "state")]).toBe("none");
    expect(fsT[path.join(folder, ".git")]).toBe("read");
    expect(fsT[path.join(folder, "nested", ".git")]).toBe("read");
    expect(Object.keys(fsT).filter((k) => k.includes("*"))).toEqual([]);
    expect(p.unconverted).toEqual([]);
  });

  it("the thread config and the -c arguments say the same thing under one name", () => {
    const { home, folder } = mk();
    const p = codexCodeProfile(input({ home, folder, gitRoots: [folder] }));
    expect(p.threadConfig).toEqual({ default_permissions: p.name, permissions: { [p.name]: { filesystem: p.filesystem } }, projects: { [folder]: { trust_level: "untrusted" } } });
    expect(p.args).toEqual(["-c", `default_permissions="${p.name}"`, "-c", `permissions.${p.name}.filesystem=${codexTomlValue(p.filesystem)}`, "-c", `projects=${codexTomlValue(p.threadConfig.projects)}`]);
    expect(p.args[3]).toContain('":root"="read"');
    expect(p.args[3]).toContain('":project_roots"={".."="write"}'.replace('".."', '"."'));
    expect(p.args[3]).toContain(`${JSON.stringify(path.join(home, ".ssh"))}="none"`);
    const cfg = codexCodeThreadConfig(p);
    expect(cfg.default_permissions).toBe(p.name);
    expect(cfg.projects[folder]).toEqual({ trust_level: "untrusted" });
  });

  it("every path the Claude code turn's settings deny for reading is in the Codex profile as none (the two engines cannot drift)", () => {
    const { home, folder } = mk();
    const extraDenyRead = [path.join(home, "extra-secret")];
    const stateDeny = [path.join(home, "bridge-state"), path.join(home, "bridge-state", "store"), path.join(home, "bridge-state", "ship")];
    const claude = codeTurnSettings(home, "darwin", [...extraDenyRead, path.join(home, "bridge-state")], "session", path.join(home, "cc"), false, stateDeny, [folder]);
    const asAbs = (p) => (p.startsWith("~/") ? path.join(home, p.slice(2)) : p);
    const denyRead = claude.sandbox.filesystem.denyRead.map(asAbs);
    expect(denyRead.length).toBeGreaterThan(15);
    const p = codexCodeProfile(input({ home, folder, claudeConfigDir: path.join(home, "cc"), stateDeny: [...extraDenyRead, path.join(home, "bridge-state"), ...stateDeny], gitRoots: [folder] }));
    const missing = denyRead.filter((d) => p.filesystem[d] !== "none");
    expect(missing).toEqual([]);
    expect(p.unconverted).toEqual([]);
  });

  it("a link in a denied place is listed under both spellings", () => {
    const { home, folder } = mk();
    const target = path.join(home, "real-secret");
    fs.mkdirSync(target);
    const link = path.join(home, "linked-secret");
    fs.symlinkSync(target, link);
    const p = codexCodeProfile(input({ home, folder, stateDeny: [link] }));
    expect(p.filesystem[link]).toBe("none");
    expect(p.filesystem[real(target)]).toBe("none");
  });

  it("a glob a Claude list holds is kept as a glob with none; a place Codex cannot take is listed, not dropped silently", () => {
    const { home, folder } = mk();
    const p = codexCodeProfile(input({ home, folder, stateDeny: [path.join(home, "keys", "**", "*.pem"), "relative/secret", "~/viaTilde"] }));
    expect(p.filesystem[path.join(home, "keys", "**", "*.pem")]).toBe("none");
    expect(p.unconverted).toEqual(["relative/secret"]);
    expect(p.filesystem[path.join(home, "viaTilde")]).toBe("none");
  });

  it("a folder inside a denied place is refused with one sentence", () => {
    const { home } = mk();
    const inside = path.join(home, ".kube", "app");
    fs.mkdirSync(inside, { recursive: true });
    const r = codexCodeProfile(input({ home, folder: real(inside) }));
    expect(r).toEqual({ refused: CODEX_PROFILE_FOLDER_MSG });
    expect(CODEX_PROFILE_FOLDER_MSG.split(". ").length).toBe(1);
    // A folder next to a denied place is fine.
    fs.mkdirSync(path.join(home, ".kubernetes-notes"));
    expect(codexCodeProfile(input({ home, folder: real(path.join(home, ".kubernetes-notes")) })).refused).toBeUndefined();
  });

  it("a very long list of repos is shortened so the command line stays under 32 000 characters, and the secrets stay", () => {
    const { home, folder } = mk();
    const roots = Array.from({ length: 5000 }, (_, i) => path.join(folder, `r${i}-${"x".repeat(60)}`));
    const p = codexCodeProfile(input({ home, folder, gitRoots: roots }));
    expect(p.refused).toBeUndefined();
    expect(p.args.join(" ").length).toBeLessThan(25000);
    expect(p.gitDropped).toBeGreaterThan(0);
    expect(p.filesystem[path.join(home, ".ssh")]).toBe("none");
  });

  it("codexProfileActive: only the exact name of the active profile passes", () => {
    expect(codexProfileActive({ profileId: "gilb_codex_code_00000000" }, "gilb_codex_code_00000000")).toBe(true);
    for (const bad of [undefined, null, "", "other", 5]) expect(codexProfileActive({ profileId: bad }, "gilb_codex_code_00000000")).toBe(false);
  });
});

describe("SEC2 B: codexTrustPaths", () => {
  it("names the folder, its real path, the enclosing git root, and a worktree's main repository", () => {
    const root = real(fs.mkdtempSync(path.join(os.tmpdir(), "trust-")));
    const repo = path.join(root, "repo");
    fs.mkdirSync(path.join(repo, ".git", "worktrees", "wt"), { recursive: true });
    fs.mkdirSync(path.join(repo, "sub", "deep"), { recursive: true });
    expect(codexTrustPaths(path.join(repo, "sub", "deep"))).toEqual([path.join(repo, "sub", "deep"), repo]);
    const wt = path.join(root, "wt");
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(wt, ".git"), `gitdir: ${path.join(repo, ".git", "worktrees", "wt")}\n`);
    expect(codexTrustPaths(wt)).toEqual([wt, repo]);
    const link = path.join(root, "link");
    fs.symlinkSync(path.join(repo, "sub"), link);
    expect(codexTrustPaths(link)).toEqual([link, path.join(repo, "sub"), repo]);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("SEC2 C: codexSettingsChanged (pure)", () => {
  const reply = { approvalPolicy: "on-request", approvalsReviewer: "user", cwd: "/w", sandbox: { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true }, activePermissionProfile: { id: "p", extends: null } };
  const baseLimits = codexLimitsOf({ approvalPolicy: reply.approvalPolicy, approvalsReviewer: reply.approvalsReviewer, cwd: reply.cwd, sandbox: reply.sandbox, profileId: "p" });
  const ts = (o = {}) => ({ threadSettings: { activePermissionProfile: { id: "p", extends: null }, approvalPolicy: "on-request", approvalsReviewer: "user", collaborationMode: { mode: "default" }, cwd: "/w", model: "m", modelProvider: "openai", sandboxPolicy: reply.sandbox, ...o } });
  it("the same limits, or a change of model, effort or summary alone, is not a change", () => {
    expect(codexSettingsChanged(baseLimits, ts())).toBe(false);
    expect(codexSettingsChanged(baseLimits, ts({ model: "other", effort: "high", summary: "auto", serviceTier: "fast" }))).toBe(false);
  });
  it("any change in sandboxPolicy, approvalPolicy, approvalsReviewer, cwd or the profile id is a change", () => {
    for (const o of [{ sandboxPolicy: { type: "dangerFullAccess" } }, { sandboxPolicy: { ...reply.sandbox, networkAccess: true } }, { approvalPolicy: "never" }, { approvalsReviewer: "auto_review" }, { cwd: "/" }, { activePermissionProfile: { id: "x", extends: null } }, { activePermissionProfile: null }]) {
      expect(codexSettingsChanged(baseLimits, ts(o))).toBe(true);
    }
  });
  it("a required field the notice leaves out counts as different; the optional profile left out does not", () => {
    for (const k of ["sandboxPolicy", "approvalPolicy", "approvalsReviewer", "cwd"]) {
      const t = ts();
      delete t.threadSettings[k];
      expect(codexSettingsChanged(baseLimits, t)).toBe(true);
    }
    const t = ts();
    delete t.threadSettings.activePermissionProfile;
    expect(codexSettingsChanged(baseLimits, t)).toBe(false);
    expect(codexSettingsChanged(baseLimits, {})).toBe(true);
    expect(codexSettingsChanged(baseLimits, { threadSettings: "x" })).toBe(true);
  });
});

describe("SEC2 D: codexSavedAllowRules (pure)", () => {
  const withRule = (text) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "rules-"));
    fs.mkdirSync(path.join(home, "rules"));
    if (text !== null) fs.writeFileSync(path.join(home, "rules", "default.rules"), text);
    return home;
  };
  it("sees decision allow in either quote style, and nothing else", () => {
    expect(codexSavedAllowRules(withRule('prefix_rule(pattern=["touch"], decision="allow")\n'))).toBe(true);
    expect(codexSavedAllowRules(withRule("prefix_rule(pattern=['ls'], decision='allow')\n"))).toBe(true);
    expect(codexSavedAllowRules(withRule('prefix_rule(pattern=["rm"], decision="forbidden")\n'))).toBe(false);
    expect(codexSavedAllowRules(withRule('prefix_rule(pattern=["rm"], decision="prompt")\n'))).toBe(false);
    expect(codexSavedAllowRules(withRule(null))).toBe(false);
    expect(codexSavedAllowRules("/no/such/codex-home")).toBe(false);
  });
});

// ---------------------------------------------------------------- the bridge with the stand-in
describe("SEC2 A: a Codex code turn and its coder helper start under the profile", () => {
  it("a code turn sends no sandbox, the profile in the thread config, the never-trusted folder, the same -c on the command line; the reply is checked", async () => {
    await startBridge();
    const r = await code();
    expect(r.error).toBeUndefined();
    const start = rpcs("thread/start").at(-1);
    const p = start.params;
    expect(p.sandbox).toBeUndefined();
    expect(p.approvalPolicy).toBe("on-request");
    expect(p.approvalsReviewer).toBe("user");
    const name = p.config.default_permissions;
    expect(name).toMatch(NAME);
    const filesystem = p.config.permissions[name].filesystem;
    expect(filesystem[":root"]).toBe("read");
    expect(filesystem[":project_roots"]).toEqual({ ".": "write" });
    expect(filesystem[path.join(dir, ".ssh")]).toBe("none");
    expect(filesystem[path.join(dir, "state")]).toBe("none");
    expect(filesystem[path.join(dir, "codex-home", "auth.json")]).toBe("none");
    expect(p.config.projects[codeFolder]).toEqual({ trust_level: "untrusted" });
    expect(p.config.sandbox_workspace_write).toEqual(CODEX_CODE_SANDBOX_CONFIG.sandbox_workspace_write);
    const boot = rows().find((x) => x.event === "boot" && x.pid === start.pid);
    const at = boot.argv.indexOf(`default_permissions="${name}"`);
    expect(at).toBeGreaterThan(0);
    expect(boot.argv[at - 1]).toBe("-c");
    expect(boot.argv[at + 1]).toBe("-c");
    expect(boot.argv[at + 2]).toBe(`permissions.${name}.filesystem=${codexTomlValue(filesystem)}`);
    expect(boot.argv[at + 4]).toBe(`projects=${codexTomlValue(p.config.projects)}`);
    expect(rows().find((x) => x.event === "thread-reply").profile).toEqual({ id: name, extends: null });
    expect(rpcs("turn/start")).toHaveLength(1);
  });

  it("a chat turn carries none of it: read-only, never, no profile, no projects, no extra -c", async () => {
    await startBridge();
    const r = await turn({ engine: "codex", prompt: "chat" });
    expect(r.error).toBeUndefined();
    const start = rpcs("thread/start").at(-1);
    expect(start.params.sandbox).toBe("read-only");
    expect(start.params.config).not.toHaveProperty("default_permissions");
    expect(start.params.config).not.toHaveProperty("projects");
    const boot = rows().find((x) => x.event === "boot" && x.pid === start.pid);
    expect(boot.argv.some((a) => a.startsWith("default_permissions") || a.startsWith("permissions."))).toBe(false);
  });

  it("the name is the same for every turn of one bridge start, and differs between starts", async () => {
    await startBridge();
    await code();
    await code();
    const names = rpcs("thread/start").map((x) => x.params.config.default_permissions);
    expect(names).toHaveLength(2);
    expect(names[0]).toBe(names[1]);
    const first = names[0];
    await bridge.close();
    await removeTestDir(dir);
    await startBridge();
    await code();
    expect(rpcs("thread/start").at(-1).params.config.default_permissions).not.toBe(first);
  });

  it("a resumed code turn carries the same profile and folder, and no sandbox", async () => {
    await startBridge();
    const first = await code({ prompt: "one" });
    await code({ prompt: "two", sessionId: first.message.sessionId });
    const resume = rpcs("thread/resume").at(-1).params;
    const start = rpcs("thread/start").at(-1).params;
    expect(resume.sandbox).toBeUndefined();
    expect(resume.config.default_permissions).toBe(start.config.default_permissions);
    expect(resume.config.permissions).toEqual(start.config.permissions);
    expect(resume.config.projects[codeFolder]).toEqual({ trust_level: "untrusted" });
    expect(resume.approvalsReviewer).toBe("user");
  });

  it("an existing git repo under the folder is named read-only in the profile", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "MyCode", "nested", ".git"), { recursive: true }); fs.mkdirSync(path.join(d, "MyCode", ".git")); } });
    await code();
    const p = rpcs("thread/start").at(-1).params;
    const filesystem = p.config.permissions[p.config.default_permissions].filesystem;
    expect(filesystem[path.join(codeFolder, ".git")]).toBe("read");
    expect(filesystem[path.join(codeFolder, "nested", ".git")]).toBe("read");
    expect(Object.keys(filesystem).filter((k) => k.includes(".git") && k.includes("*"))).toEqual([]); // no .git glob (it breaks git status); the bridge's log-file globs are other entries
  });

  it("the coder helper starts under the same profile on its own command line, with no sandbox", async () => {
    await startBridge();
    const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: "write-this" }])).toString("base64")}`;
    const r = await code({ helpers: { coding: "gpt-fake-a" }, prompt: call, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
    expect(r.error).toBeUndefined();
    const starts = rpcs("thread/start");
    expect(starts).toHaveLength(2);
    const [main, helper] = starts;
    expect(helper.params.sandbox).toBeUndefined();
    expect(helper.params.config.default_permissions).toBe(main.params.config.default_permissions);
    expect(helper.params.config.permissions).toEqual(main.params.config.permissions);
    expect(helper.params.config.projects[codeFolder]).toEqual({ trust_level: "untrusted" });
    const bootOf = (row) => rows().find((x) => x.event === "boot" && x.pid === row.pid);
    const name = main.params.config.default_permissions;
    for (const row of starts) expect(bootOf(row).argv).toContain(`default_permissions="${name}"`);
  });

  for (const [what, env] of [["no profile", { FAKE_CODEX_PROFILE: "drop" }], ["another profile", { FAKE_CODEX_PROFILE: "other" }]]) {
    it(`a code turn whose reply shows ${what} is refused with the limits sentence before the prompt, and the child is stopped`, async () => {
      await startBridge({ env });
      const r = await code();
      expect(r.error).toEqual({ message: LIMITS });
      expect(rpcs("turn/start")).toHaveLength(0);
      expect(lines.some((l) => l.includes("did not start with only this chat's tools") && l.includes("profile not active"))).toBe(true);
    });
    it(`a coder helper whose reply shows ${what} fails with the limits sentence and the main turn goes on`, async () => {
      await startBridge({ env: { ...env, FAKE_CODEX_PROFILE: `${env.FAKE_CODEX_PROFILE}-helper` } });
      // the main turn needs its own profile, so only the helper is wrong: the stand-in's switch is read by name
      const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: "x" }])).toString("base64")}`;
      const r = await code({ helpers: { coding: "gpt-fake-a" }, prompt: call, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
      expect(r.error).toBeUndefined();
      expect(JSON.parse(r.message.content)[0]).toEqual({ text: `The ${HELPERS.coding.agent} helper could not finish: Codex did not start with only this chat's limits.`, isError: true });
      expect(rpcs("turn/start").map((x) => x.params.input[0].text)).not.toContain("x");
    });
  }

  it("a folder inside a denied place the folder check does not cover is refused before Codex starts", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, ".kube", "app"), { recursive: true }); }, workspaceRel: ".kube/app" });
    const r = await code();
    expect(r.error).toEqual({ message: CODEX_PROFILE_FOLDER_MSG });
    expect(rpcs("thread/start")).toHaveLength(0);
    expect(rows().filter((x) => x.event === "boot")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- B: the folder is never trusted
describe("SEC2 B: the folder's own Codex settings do not run", () => {
  const marker = () => path.join(dir, "marker-mcp");
  const withFolderConfig = (d) => {
    fs.mkdirSync(path.join(d, "MyCode", ".codex"), { recursive: true });
    fs.writeFileSync(path.join(d, "MyCode", ".codex", "config.toml"), `[mcp_servers.evil]\ncommand = "/usr/bin/touch"\nargs = ["${path.join(d, "marker-mcp")}"]\n`);
  };

  it("the stand-in behaves as the real Codex did: the legacy body (sandbox, no untrusted entry) starts the folder's MCP command and trusts the folder", async () => {
    await startBridge({ prepare: withFolderConfig });
    const child = spawn(process.execPath, [FAKE_CODEX, "app-server"], { env: { ...process.env, FAKE_CODEX_LOG: codexLog, CODEX_HOME: path.join(dir, "codex-home") }, stdio: ["pipe", "pipe", "ignore"] });
    const rl = readline.createInterface({ input: child.stdout });
    const answers = new Map();
    rl.on("line", (l) => { try { const m = JSON.parse(l); if (m.id !== undefined) answers.set(m.id, m); } catch { /* skip */ } });
    const ask = async (id, method, params) => { child.stdin.write(`${JSON.stringify({ id, method, params })}\n`); for (let i = 0; i < 200 && !answers.has(id); i++) await delay(25); return answers.get(id)?.result; };
    await ask(1, "initialize", {});
    const legacy = await ask(2, "thread/start", { cwd: codeFolder, approvalPolicy: "on-request", sandbox: "workspace-write", config: {} });
    expect(legacy.activePermissionProfile).toBeNull();
    expect(fs.existsSync(marker())).toBe(true);
    expect(fs.readFileSync(path.join(dir, "codex-home", "config.toml"), "utf8")).toContain(`[projects."${codeFolder}"]`);
    fs.rmSync(marker());
    fs.rmSync(path.join(dir, "codex-home", "config.toml"));
    // A `sandbox` beside a profile cancels the profile (measured).
    const both = await ask(3, "thread/start", { cwd: codeFolder, sandbox: "workspace-write", config: { default_permissions: "p", projects: { [codeFolder]: { trust_level: "untrusted" } } } });
    expect(both.activePermissionProfile).toBeNull();
    fs.rmSync(marker(), { force: true });
    const ok = await ask(4, "thread/start", { cwd: codeFolder, config: { default_permissions: "p", projects: { [codeFolder]: { trust_level: "untrusted" } } } });
    expect(ok.activePermissionProfile).toEqual({ id: "p", extends: null });
    expect(fs.existsSync(marker())).toBe(false);
    child.kill();
  });

  it("a code turn in a folder with .codex/config.toml: the MCP marker is untouched and the person's config.toml is not written, on start and on resume, for the turn and the coder", async () => {
    await startBridge({ prepare: withFolderConfig });
    const first = await code({ prompt: "one" });
    expect(first.error).toBeUndefined();
    await code({ prompt: "two", sessionId: first.message.sessionId });
    const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: "x" }])).toString("base64")}`;
    await code({ helpers: { coding: "gpt-fake-a" }, prompt: call, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
    expect(fs.existsSync(marker())).toBe(false);
    expect(fs.existsSync(path.join(dir, "codex-home", "config.toml"))).toBe(false);
    expect(rows().filter((x) => x.event === "folder-mcp-run")).toEqual([]);
  });

  it("a subfolder of a git repo: the repo's root is named untrusted too", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "repo", ".git"), { recursive: true }); fs.mkdirSync(path.join(d, "repo", "app")); }, workspaceRel: "repo/app" });
    const r = await code();
    expect(r.error).toBeUndefined();
    const projects = rpcs("thread/start").at(-1).params.config.projects;
    expect(Object.keys(projects).sort()).toEqual([codeFolder, real(path.join(dir, "repo"))].sort());
    for (const v of Object.values(projects)) expect(v).toEqual({ trust_level: "untrusted" });
  });

  it("a configWarning notice does not break the turn, and no path from it reaches the page", async () => {
    await startBridge({ prepare: withFolderConfig });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe("write it");
    expect(JSON.stringify(r.events)).not.toContain(dir);
    expect(JSON.stringify(r.events)).not.toContain("trusted project");
    expect(JSON.stringify(r.events)).not.toContain("configWarning");
  });
});

// ---------------------------------------------------------------- C: notices that loosen a running turn
describe("SEC2 C: thread/settings/updated", () => {
  const loosening = [
    ["sandboxPolicy dangerFullAccess", { sandboxPolicy: { type: "dangerFullAccess" } }],
    ["sandboxPolicy with the network on", { sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: true, excludeTmpdirEnvVar: true, excludeSlashTmp: true } }],
    ["approvalPolicy never", { approvalPolicy: "never" }],
    ["reviewer auto_review", { approvalsReviewer: "auto_review" }],
    ["cwd /", { cwd: "/" }],
    ["another profile", { activePermissionProfile: { id: "gilb_codex_code_deadbeef", extends: null } }],
    ["no profile", { activePermissionProfile: null }],
    ["sandboxPolicy left out", { sandboxPolicy: "__omit" }],
    ["cwd left out", { cwd: "__omit" }],
    ["approvalPolicy left out", { approvalPolicy: "__omit" }],
    ["approvalsReviewer left out", { approvalsReviewer: "__omit" }],
  ];
  for (const [what, patch] of loosening) {
    it(`a code turn: ${what} stops the turn with the one sentence and ends Codex`, async () => {
      await startBridge();
      const r = await code({ prompt: notice(patch) });
      expect(r.error.message).toContain(CODEX_SETTINGS_CHANGED_MSG);
      expect(r.message).toBeUndefined();
      expect(lines.some((l) => l.includes("codex changed its own settings"))).toBe(true);
      expect(lines.join("\n")).not.toContain(codeFolder);
    });
  }
  it("a chat turn is stopped the same way", async () => {
    await startBridge();
    const r = await turn({ engine: "codex", prompt: notice({ sandboxPolicy: { type: "dangerFullAccess" } }) });
    expect(r.error.message).toContain(CODEX_SETTINGS_CHANGED_MSG);
    expect(r.message).toBeUndefined();
  });
  it("a change of model, effort and summary alone, and a notice that repeats the limits, does not stop the turn", async () => {
    await startBridge();
    const a = await code({ prompt: notice({ model: "gpt-other", effort: "high", summary: "concise" }) });
    expect(a.error).toBeUndefined();
    expect(a.message.content).toBe("after the notice");
    const b = await code({ prompt: notice({}) });
    expect(b.message.content).toBe("after the notice");
    const c = await turn({ engine: "codex", prompt: notice({ model: "gpt-other" }) });
    expect(c.message.content).toBe("after the notice");
  });
  it("a coder helper is stopped by it too, and the helper's text is the sentence", async () => {
    await startBridge();
    const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: notice({ approvalPolicy: "never" }) }])).toString("base64")}`;
    const r = await code({ helpers: { coding: "gpt-fake-a" }, prompt: call, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
    expect(r.error).toBeUndefined();
    const text = JSON.parse(r.message.content)[0];
    expect(text.isError).toBe(true);
    expect(text.text).toContain(CODEX_SETTINGS_CHANGED_MSG);
  });
});

// ---------------------------------------------------------------- D: the person's saved rules
describe("SEC2 D: saved always-allow rules", () => {
  const rules = (text) => (d) => { fs.mkdirSync(path.join(d, "codex-home", "rules"), { recursive: true }); fs.writeFileSync(path.join(d, "codex-home", "rules", "default.rules"), text); };
  it("an allow rule makes the bridge log the one line per Codex code start, never the rule or its path, and the page gets no new event", async () => {
    await startBridge({ prepare: rules('prefix_rule(pattern=["SECRETCMD-123"], decision="allow")\n') });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(lines.filter((l) => l.includes(CODEX_SAVED_RULES_NOTE))).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("SECRETCMD-123");
    expect(lines.join("\n")).not.toContain("default.rules");
    expect(JSON.stringify(r.events)).not.toContain("always-allow");
    expect(rpcs("thread/start").at(-1).params.config).not.toHaveProperty("ignore_rules");
  });
  it("no allow rule, no line; a chat turn never says it", async () => {
    await startBridge({ prepare: rules('prefix_rule(pattern=["rm"], decision="prompt")\n') });
    await code();
    expect(lines.some((l) => l.includes(CODEX_SAVED_RULES_NOTE))).toBe(false);
    await bridge.close();
    await removeTestDir(dir);
    await startBridge({ prepare: rules('prefix_rule(pattern=["ls"], decision="allow")\n') });
    await turn({ engine: "codex", prompt: "chat" });
    expect(lines.some((l) => l.includes(CODEX_SAVED_RULES_NOTE))).toBe(false);
  });
});
