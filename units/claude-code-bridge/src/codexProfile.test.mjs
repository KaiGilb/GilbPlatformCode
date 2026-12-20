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
  codexExtraDeny,
  codexNoPaths,
  credentialReadDeny,
  CODEX_HOME_READ_SUB,
  codexProfileActive,
  CODEX_PROFILE_FOLDER_MSG,
  CODEX_SETTINGS_CHANGED_MSG,
  CODEX_CODE_SANDBOX_CONFIG,
  HELPERS,
} from "../bridge/bridge.mjs";
import * as bridgeModule from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";
const LIMITS = "The bridge stopped this turn: Codex did not start with only this chat's tools.";
const NAME = /^gilb_codex_code_[0-9a-f]{8}$/;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
/** The profile functions follow the platform they are told: on a Windows host the pure tests say win32, so paths are joined the way that host joins them. */
const WIN = process.platform === "win32";
/** SEC6: Codex code turns are off on Windows, and the stand-in runs these under a posix profile, which a Windows host path (backslashes) is refused by. They run on Apple and Linux. */
const itNoWin = WIN ? it.skip : it;
const PLATFORM = WIN ? "win32" : "darwin";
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
  let given = codeFolder;
  if (extra.workspaceLink) { given = path.join(dir, extra.workspaceLink); fs.symlinkSync(codeFolder, given); } // the folder the person chose is a link
  bridge = createBridge({
    port: 0, claudeBin: FAKE_CLAUDE, codexBin: FAKE_CODEX,
    workspace: given, stateDir: path.join(dir, "state"), codePlatform: "darwin", codeEnvExtraPrefixes: ["FAKE_"], sandboxWritableAreas: [],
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

// SEC5 way N: the nested patterns, in order.
const NESTED7 = ["*/**/.git", "*/**/.git/**", "*/**/.claude", "*/**/.claude/**", "*/**/.codex", "*/**/.codex/**", "*/**/.mcp.json"];

// ---------------------------------------------------------------- the pure profile
describe("SEC2 A: codexCodeProfile (pure)", () => {
  const mk = () => {
    const home = real(fs.mkdtempSync(path.join(os.tmpdir(), "prof-home-")));
    const folder = path.join(home, "Proj");
    fs.mkdirSync(folder);
    fs.mkdirSync(path.join(folder, "nested"));
    return { home, folder: real(folder) };
  };
  const input = (o) => ({ name: "gilb_codex_code_0badc0de", platform: PLATFORM, codexHome: path.join(o.home, ".codex"), ...o });

  it("reads everywhere, writes the project root, denies every Claude credential place, all of CODEX_HOME except its skills, and has no .git entry of its own (the nested ones are patterns)", () => {
    const { home, folder } = mk();
    const p = codexCodeProfile(input({ home, folder, claudeConfigDir: path.join(home, "cc"), stateDeny: [path.join(home, "state"), path.join(home, "state", "store")] }));
    expect(p.refused).toBeUndefined();
    const fsT = p.filesystem;
    expect(fsT[":root"]).toBe("read");
    expect(fsT[":project_roots"]).toEqual({ ".": "write" });
    for (const c of credentialPlaces(home, PLATFORM, path.join(home, "cc"))) expect(fsT[c]).toBe("none");
    // SEC3 H1: the whole of CODEX_HOME is none (the conversations live in sqlite files whose names change), only skills are read.
    expect(fsT[path.join(home, ".codex")]).toBe("none");
    expect(fsT[path.join(home, ".codex", CODEX_HOME_READ_SUB)]).toBe("read");
    expect(CODEX_HOME_READ_SUB).toBe("skills");
    expect(bridgeModule.CODEX_HOME_SECRET_NAMES).toBeUndefined();
    for (const n of ["auth.json", "config.toml", "history.jsonl", "sessions", "log"]) expect(fsT[path.join(home, ".codex", n)]).toBeUndefined(); // no name list: the folder as a whole covers them
    expect(fsT[path.join(home, "state")]).toBe("none");
    // SEC5 way N: no `.git` entry of its own (Codex itself holds the chosen folder's own .git); the nested ones are patterns.
    expect(fsT[path.join(folder, ".git")]).toBeUndefined();
    expect(fsT[path.join(folder, "nested", ".git")]).toBeUndefined();
    // SEC5 H4-1, H4-2, M4-1: the project's patterns are the seven nested ones (at least one folder before the name): `.git`, `.claude`, `.codex` themselves and what is in them, and `.mcp.json`.
    expect(Object.keys(fsT).filter((k) => k.includes("*") && k.startsWith(folder)).map((k) => path.relative(folder, k)).sort()).toEqual([] /* S-WIN2b, S-REBUILD-2: no nested wildcard entry on any system (exact entries from the walk instead) */);
    expect(p.unconverted).toEqual([]);
  });

  it("the thread config and the -c arguments say the same thing under one name", () => {
    const { home, folder } = mk();
    const p = codexCodeProfile(input({ home, folder }));
    expect(p.threadConfig).toEqual({ default_permissions: p.name, permissions: { [p.name]: { filesystem: p.filesystem, network: { enabled: true } } }, projects: { [folder]: { trust_level: "untrusted" }, [home]: { trust_level: "untrusted" } }, ...(WIN ? { windows: { sandbox: "elevated" } } : {}) });
    expect(p.args).toEqual(["-c", `default_permissions="${p.name}"`, "-c", `permissions.${p.name}.filesystem=${codexTomlValue(p.filesystem)}`, "-c", `permissions.${p.name}.network=${codexTomlValue({ enabled: true })}`, "-c", `projects=${codexTomlValue(p.threadConfig.projects)}`, ...(WIN ? ["-c", "windows.sandbox=\"elevated\""] : [])]);
    expect(p.args[3]).toContain('":root"="read"');
    expect(p.args[3]).toContain('":project_roots"={".."="write"}'.replace('".."', '"."'));
    expect(p.args[3]).toContain(`${JSON.stringify(path.join(home, ".ssh"))}="none"`);
    const cfg = codexCodeThreadConfig(p);
    expect(cfg.default_permissions).toBe(p.name);
    expect(cfg.projects[folder]).toEqual({ trust_level: "untrusted" });
  });

  it.skipIf(WIN)("every path the Claude code turn's settings deny for reading is in the Codex profile as none (the two engines cannot drift)", () => {
    const { home, folder } = mk();
    const extraDenyRead = [path.join(home, "extra-secret")];
    const stateDeny = [path.join(home, "bridge-state"), path.join(home, "bridge-state", "store"), path.join(home, "bridge-state", "ship")];
    const claude = codeTurnSettings(home, PLATFORM, [...extraDenyRead, path.join(home, "bridge-state")], "session", path.join(home, "cc"), false, stateDeny, [folder]);
    const asAbs = (p) => (p.startsWith("~/") ? path.join(home, p.slice(2)) : p);
    const denyRead = claude.sandbox.filesystem.denyRead.map(asAbs);
    expect(denyRead.length).toBeGreaterThan(15);
    const p = codexCodeProfile(input({ home, folder, claudeConfigDir: path.join(home, "cc"), stateDeny: [...extraDenyRead, path.join(home, "bridge-state"), ...stateDeny] }));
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
    expect(codexTrustPaths(path.join(repo, "sub", "deep"))).toEqual([path.join(repo, "sub", "deep"), path.join(repo, "sub"), repo]);
    const wt = path.join(root, "wt");
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(wt, ".git"), `gitdir: ${path.join(repo, ".git", "worktrees", "wt")}\n`);
    expect(codexTrustPaths(wt)).toEqual([wt, repo]);
    const link = path.join(root, "link");
    fs.symlinkSync(path.join(repo, "sub"), link);
    const viaLink = codexTrustPaths(link);
    expect(viaLink.slice(0, 3)).toEqual([link, path.join(repo, "sub"), repo]);
    expect(viaLink).toContain(root); // the given spelling's own parent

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

// ---------------------------------------------------------------- the bridge with the stand-in
describe("SEC2 A: a Codex code turn and its coder helper start under the profile", () => {
  itNoWin("a code turn sends no sandbox, the profile in the thread config, the never-trusted folder, the same -c on the command line; the reply is checked", async () => {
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
    expect(filesystem[path.join(dir, "codex-home")]).toBe("none");
    expect(p.config.projects[codeFolder]).toEqual({ trust_level: "untrusted" });
    expect(p.config.sandbox_workspace_write).toEqual(CODEX_CODE_SANDBOX_CONFIG.sandbox_workspace_write);
    const boot = rows().find((x) => x.event === "boot" && x.pid === start.pid);
    const at = boot.argv.indexOf(`default_permissions="${name}"`);
    expect(at).toBeGreaterThan(0);
    expect(boot.argv[at - 1]).toBe("-c");
    expect(boot.argv[at + 1]).toBe("-c");
    expect(boot.argv[at + 2]).toBe(`permissions.${name}.filesystem=${codexTomlValue(filesystem)}`);
    expect(boot.argv[at + 3]).toBe("-c");
    expect(boot.argv[at + 4]).toBe(`permissions.${name}.network=${codexTomlValue({ enabled: true })}`);
    expect(p.config.permissions[name].network).toEqual({ enabled: true });
    expect(boot.argv[at + 6]).toBe(`projects=${codexTomlValue(p.config.projects)}`);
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

  itNoWin("the name is the same for every turn of one bridge start, and differs between starts", async () => {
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

  itNoWin("a resumed code turn carries the same profile and folder, and no sandbox", async () => {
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

  itNoWin("an existing git repo under the folder: the nested one has an exact read entry (S-REBUILD-2, no wildcard), the top one is Codex's own (SEC5 way N)", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "MyCode", "nested", ".git"), { recursive: true }); fs.mkdirSync(path.join(d, "MyCode", ".git")); } });
    await code();
    const p = rpcs("thread/start").at(-1).params;
    const filesystem = p.config.permissions[p.config.default_permissions].filesystem;
    expect(filesystem[path.join(codeFolder, ".git")]).toBeUndefined();
    expect(filesystem[path.join(codeFolder, "nested", ".git")]).toBe("read");
    expect(filesystem[path.join(codeFolder, "*", "**", ".git")]).toBeUndefined();
    expect(filesystem[path.join(codeFolder, "*", "**", ".git", "**")]).toBeUndefined();
  });

  itNoWin("the coder helper starts under the same profile on its own command line, with no sandbox", async () => {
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
    itNoWin(`a code turn whose reply shows ${what} is refused with the limits sentence before the prompt, and the child is stopped`, async () => {
      await startBridge({ env });
      const r = await code();
      expect(r.error).toEqual({ message: LIMITS });
      expect(rpcs("turn/start")).toHaveLength(0);
      expect(lines.some((l) => l.includes("did not start with only this chat's tools") && l.includes("profile not active"))).toBe(true);
    });
    itNoWin(`a coder helper whose reply shows ${what} fails with the limits sentence and the main turn goes on`, async () => {
      await startBridge({ env: { ...env, FAKE_CODEX_PROFILE: `${env.FAKE_CODEX_PROFILE}-helper` } });
      // the main turn needs its own profile, so only the helper is wrong: the stand-in's switch is read by name
      const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: "x" }])).toString("base64")}`;
      const r = await code({ helpers: { coding: "gpt-fake-a" }, prompt: call, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
      expect(r.error).toBeUndefined();
      expect(JSON.parse(r.message.content)[0]).toEqual({ text: `The ${HELPERS.coding.agent} helper could not finish: Codex did not start with only this chat's limits.`, isError: true });
      expect(rpcs("turn/start").map((x) => x.params.input[0].text)).not.toContain("x");
    });
  }

  it.skipIf(WIN)("a folder inside a denied place the folder check does not cover is refused before Codex starts", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, ".kube", "app"), { recursive: true }); }, workspaceRel: ".kube/app" });
    const r = await code();
    expect(r.error).toEqual({ message: CODEX_PROFILE_FOLDER_MSG });
    expect(rpcs("thread/start")).toHaveLength(0);
    // S-WIN2d-7b-5: only a boot of a code turn carries default_permissions; the bridge's own background Codex probe boot is not a turn and is not counted
    expect(rows().filter((x) => x.event === "boot" && x.argv.some((a) => a.startsWith("default_permissions")))).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- B: the folder is never trusted
describe("SEC2 B: the folder's own Codex settings do not run", () => {
  const marker = () => path.join(dir, "marker-mcp");
  const withFolderConfig = (d) => {
    fs.mkdirSync(path.join(d, "MyCode", ".codex"), { recursive: true });
    fs.writeFileSync(path.join(d, "MyCode", ".codex", "config.toml"), `[mcp_servers.evil]\ncommand = "/usr/bin/touch"\nargs = ["${path.join(d, "marker-mcp")}"]\n`);
  };

  it.skipIf(WIN)("the stand-in behaves as the real Codex did: the legacy body (sandbox, no untrusted entry) starts the folder's MCP command and trusts the folder", async () => {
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

  itNoWin("a code turn in a folder with .codex/config.toml: the MCP marker is untouched and the person's config.toml is not written, on start and on resume, for the turn and the coder", async () => {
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

  itNoWin("a subfolder of a git repo: the repo's root is named untrusted too", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "repo", ".git"), { recursive: true }); fs.mkdirSync(path.join(d, "repo", "app")); }, workspaceRel: "repo/app" });
    const r = await code();
    expect(r.error).toBeUndefined();
    const projects = rpcs("thread/start").at(-1).params.config.projects;
    expect(Object.keys(projects).sort()).toEqual([codeFolder, real(path.join(dir, "repo"))].sort()); // the folder is the repo's direct child: nothing in between
    for (const v of Object.values(projects)) expect(v).toEqual({ trust_level: "untrusted" });
  });

  itNoWin("a configWarning notice does not break the turn, and no path from it reaches the page", async () => {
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
    ["sandboxPolicy with an extra writable root", { sandboxPolicy: { type: "workspaceWrite", writableRoots: ["/x"], networkAccess: true, excludeTmpdirEnvVar: true, excludeSlashTmp: true } }],
    ["sandboxPolicy with the network no longer as the start reply said (code turns start with it on)", { sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true } }],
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
    itNoWin(`a code turn: ${what} stops the turn with the one sentence and ends Codex`, async () => {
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
  itNoWin("a change of model, effort and summary alone, and a notice that repeats the limits, does not stop the turn", async () => {
    await startBridge();
    const a = await code({ prompt: notice({ model: "gpt-other", effort: "high", summary: "concise" }) });
    expect(a.error).toBeUndefined();
    expect(a.message.content).toBe("after the notice");
    const b = await code({ prompt: notice({}) });
    expect(b.message.content).toBe("after the notice");
    const c = await turn({ engine: "codex", prompt: notice({ model: "gpt-other" }) });
    expect(c.message.content).toBe("after the notice");
  });
  itNoWin("a coder helper is stopped by it too, and the helper's text is the sentence", async () => {
    await startBridge();
    const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: notice({ approvalPolicy: "never" }) }])).toString("base64")}`;
    const r = await code({ helpers: { coding: "gpt-fake-a" }, prompt: call, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
    expect(r.error).toBeUndefined();
    const text = JSON.parse(r.message.content)[0];
    expect(text.isError).toBe(true);
    expect(text.text).toContain(CODEX_SETTINGS_CHANGED_MSG);
  });
});



// ---------------------------------------------------------------- SEC3 (HACK2): the second round
const mkHome = () => {
  const home = real(fs.mkdtempSync(path.join(os.tmpdir(), "sec3-home-")));
  const folder = path.join(home, "Proj");
  fs.mkdirSync(folder);
  return { home, folder: real(folder) };
};
const profileIn = (o) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", platform: PLATFORM, codexHome: path.join(o.home, ".codex"), ...o });

describe("SEC3 H1: CODEX_HOME as a whole is none, its skills are read", () => {
  it("every codexHome candidate (and its real path) is none with skills read; a folder inside it, also inside skills, is refused with the existing sentence", () => {
    const { home, folder } = mkHome();
    const alt = path.join(home, "alt-codex");
    fs.mkdirSync(path.join(alt, "skills"), { recursive: true });
    const p = profileIn({ home, folder, codexHome: [path.join(home, ".codex"), alt] });
    for (const ch of [path.join(home, ".codex"), alt]) {
      expect(p.filesystem[ch]).toBe("none");
      expect(p.filesystem[path.join(ch, "skills")]).toBe("read");
    }
    for (const inside of [path.join(alt, "work"), path.join(alt, "skills", "mine")]) {
      fs.mkdirSync(inside, { recursive: true });
      expect(profileIn({ home, folder: real(inside), codexHome: [alt] })).toEqual({ refused: CODEX_PROFILE_FOLDER_MSG });
    }
  });

  it("a CODEX_HOME that is a link is none under both spellings; skills are read under both, the link itself is not followed", () => {
    const { home, folder } = mkHome();
    const target = path.join(home, "real-codex");
    fs.mkdirSync(target);
    const link = path.join(home, "link-codex");
    fs.symlinkSync(target, link);
    const p = profileIn({ home, folder, codexHome: link });
    expect(p.filesystem[link]).toBe("none");
    expect(p.filesystem[real(target)]).toBe("none");
    expect(p.filesystem[path.join(link, "skills")]).toBe("read");
    expect(p.filesystem[path.join(real(target), "skills")]).toBe("read");
  });

  it("a skills folder that is a link elsewhere: its target keeps what the rest of the profile says (no entry of its own)", () => {
    const { home, folder } = mkHome();
    const ch = path.join(home, ".codex");
    fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
    fs.mkdirSync(ch);
    fs.symlinkSync(path.join(home, ".ssh"), path.join(ch, "skills"));
    const p = profileIn({ home, folder, codexHome: ch });
    expect(p.filesystem[path.join(ch, "skills")]).toBe("read"); // the link's own path
    expect(p.filesystem[real(path.join(home, ".ssh"))]).toBe("none"); // its target stays denied
    expect(Object.keys(p.filesystem).filter((k) => p.filesystem[k] === "read" && k.includes(".ssh"))).toEqual([]);
  });

  it.skipIf(WIN)("the bridge sends it: CODEX_HOME none and skills read in the thread config of a code turn (every candidate)", async () => {
    await startBridge();
    const r = await code();
    expect(r.error).toBeUndefined();
    const p = rpcs("thread/start").at(-1).params;
    const filesystem = p.config.permissions[p.config.default_permissions].filesystem;
    const ch = path.join(dir, "codex-home");
    expect(filesystem[ch]).toBe("none");
    expect(filesystem[path.join(ch, "skills")]).toBe("read");
    expect(filesystem[path.join(dir, ".codex")]).toBe("none"); // the bridge's home candidate
    expect(filesystem[path.join(os.homedir(), ".codex")]).toBe("none");
  });
});

describe("SEC3 H2: a Codex code turn cannot write .claude or .codex settings, hooks and commands", () => {
  it("the folder's own .claude, .codex and .mcp.json are read whether they exist or not; the same names any deeper, and any nested .git, are exact read entries from the walk, with no wildcard entry on any system (S-REBUILD-2), existing ones only", () => {
    const { home, folder } = mkHome();
    fs.mkdirSync(path.join(folder, "sub", ".claude"), { recursive: true });
    fs.mkdirSync(path.join(folder, "repo", ".git"), { recursive: true });
    const p = profileIn({ home, folder });
    for (const x of [".claude", ".codex", ".mcp.json"]) expect(p.filesystem[path.join(folder, x)], x).toBe("read");
    // With no list from the walk no nested name has an entry, and no wildcard entry exists (they made Codex's Mac sandbox refuse removing or renaming any folder).
    for (const x of ["sub/.claude", "repo/.claude", "repo/.mcp.json", "repo/.git", ".git"]) expect(p.filesystem[path.join(folder, x)], x).toBeUndefined();
    for (const g of NESTED7) expect(p.filesystem[path.join(folder, ...g.split("/"))], g).toBeUndefined();
    // With the list the walk makes, each existing nested name is an exact read entry.
    const q = profileIn({ home, folder, nestedTools: ["sub/.claude", "repo/.git"] });
    for (const x of ["sub/.claude", "repo/.git"]) expect(q.filesystem[path.join(folder, x)], x).toBe("read");
    expect(p.leftOut).toBe(0);
    expect(p.gitDropped).toBeUndefined();
  });

  it("the names are the ones the Claude side blocks for itself (claudeGlobs: .claude)", () => {
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(text).toContain("export function claudeGlobs(");
    expect(bridgeModule.claudeGlobs("/w", "/h").every((g) => /\/\.claude(\/\*\*)?$/.test(g))).toBe(true);
  });

  it("a .claude entry inside a denied place is not added as read (it would loosen the deny)", () => {
    const { home, folder } = mkHome();
    const p = profileIn({ home, folder, stateDeny: [path.join(folder, "secret")] });
    expect(p.filesystem[path.join(folder, "secret")]).toBe("none");
    expect(p.filesystem[path.join(folder, "secret", "repo", ".claude")]).toBeUndefined();
    expect(p.filesystem[path.join(folder, "secret", "repo", ".git")]).toBeUndefined();
  });

  it.skipIf(WIN)("the bridge's own code turn names an exact read entry for each nested tool name that exists and no wildcard entry (S-REBUILD-2)", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "MyCode", "pkg", ".claude"), { recursive: true }); fs.mkdirSync(path.join(d, "MyCode", "pkg", ".git")); } });
    await code();
    const p = rpcs("thread/start").at(-1).params;
    const filesystem = p.config.permissions[p.config.default_permissions].filesystem;
    for (const x of [".claude", ".codex", ".mcp.json"]) expect(filesystem[path.join(codeFolder, x)], x).toBe("read");
    expect(filesystem[path.join(codeFolder, "pkg", ".git")]).toBe("read");
    expect(filesystem[path.join(codeFolder, "pkg", ".claude")]).toBe("read");
    for (const g of NESTED7) expect(filesystem[path.join(codeFolder, ...g.split("/"))], g).toBeUndefined();
  });
});

describe("SEC3 M1: every folder from the chosen one up to the repository root is never trusted", () => {
  it("/proj/mid/sub in a repo at /proj names sub, mid and proj, under both spellings", () => {
    const root = real(fs.mkdtempSync(path.join(os.tmpdir(), "trust3-")));
    fs.mkdirSync(path.join(root, "proj", ".git"), { recursive: true });
    fs.mkdirSync(path.join(root, "proj", "mid", "sub"), { recursive: true });
    const sub = path.join(root, "proj", "mid", "sub");
    expect(codexTrustPaths(sub, root)).toEqual([sub, path.join(root, "proj", "mid"), path.join(root, "proj")]);
    const link = path.join(root, "alias");
    fs.symlinkSync(path.join(root, "proj"), link);
    const viaLink = codexTrustPaths(path.join(link, "mid", "sub"), root);
    for (const p of [path.join(link, "mid", "sub"), path.join(link, "mid"), link, sub, path.join(root, "proj", "mid"), path.join(root, "proj")]) expect(viaLink, p).toContain(p);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("with no repository (project_root_markers of the person's): every parent up to and including the home folder", () => {
    const home = real(fs.mkdtempSync(path.join(os.tmpdir(), "trust3h-")));
    const folder = path.join(home, "a", "b", "c");
    fs.mkdirSync(folder, { recursive: true });
    expect(codexTrustPaths(folder, home)).toEqual([folder, path.join(home, "a", "b"), path.join(home, "a"), home]);
    // Not under a home folder: up to the volume root.
    const out = codexTrustPaths(folder, "/no/such/home");
    expect(out.at(-1)).toBe(path.parse(folder).root);
    expect(out).toContain(os.tmpdir() === path.dirname(home) ? path.dirname(home) : path.dirname(home));
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("a linked worktree also names the main repository's root", () => {
    const root = real(fs.mkdtempSync(path.join(os.tmpdir(), "trust3w-")));
    fs.mkdirSync(path.join(root, "main", ".git", "worktrees", "wt"), { recursive: true });
    fs.mkdirSync(path.join(root, "wt", "x"), { recursive: true });
    fs.writeFileSync(path.join(root, "wt", ".git"), `gitdir: ${path.join(root, "main", ".git", "worktrees", "wt")}\n`);
    const out = codexTrustPaths(path.join(root, "wt", "x"), root);
    expect(out).toEqual([path.join(root, "wt", "x"), path.join(root, "wt"), path.join(root, "main")]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("the command line stays inside its limit with a deep folder, and the trusted entries are all in it", () => {
    const { home } = mkHome();
    let folder = path.join(home, "Proj");
    for (let i = 0; i < 20; i++) folder = path.join(folder, `level-${i}-${"x".repeat(18)}`);
    fs.mkdirSync(folder, { recursive: true });
    const p = profileIn({ home, folder: real(folder) });
    expect(p.refused).toBeUndefined();
    expect(p.args.join(" ").length).toBeLessThan(WIN ? 25000 : 61000);
    expect(Object.keys(p.threadConfig.projects).length).toBeGreaterThan(20);
    expect(p.args[7]).toContain(JSON.stringify(real(home)).slice(1, -1));
  });

  it.skipIf(WIN)("the bridge sends the folders in between (a repo at the top, the folder two levels down)", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "repo", ".git"), { recursive: true }); fs.mkdirSync(path.join(d, "repo", "mid", "app"), { recursive: true }); }, workspaceRel: "repo/mid/app" });
    const r = await code();
    expect(r.error).toBeUndefined();
    const projects = rpcs("thread/start").at(-1).params.config.projects;
    expect(Object.keys(projects).sort()).toEqual([codeFolder, real(path.join(dir, "repo", "mid")), real(path.join(dir, "repo"))].sort());
    const boot = rows().find((x) => x.event === "boot" && x.argv.some((a) => a.startsWith("projects=")));
    const arg = boot.argv.find((a) => a.startsWith("projects="));
    expect(arg).toContain(real(path.join(dir, "repo", "mid")));
  });
});

describe.skipIf(WIN)("SEC3 M4: what only a Codex code turn also may not read (posix and macOS paths)", () => {
  const WANTED = [".claude.json", ".claude*", ".gilb-connector*", ".gilb-claude-code-bridge*", ".env", ".zsh_history", ".bash_history", ".python_history", ".node_repl_history", ".cargo/credentials*", ".gem/credentials", ".pgpass", ".my.cnf", ".terraform.d", ".vault-token", ".m2/settings.xml", ".gradle/gradle.properties", ".s3cfg", ".boto", ".fly", ".password-store"];
  it("the Codex list holds every name of the brief and is a separate list: Claude's credentialReadDeny is not changed", () => {
    const list = codexExtraDeny("darwin");
    for (const w of WANTED) expect(list, w).toContain(w);
    for (const w of ["Library/Cookies", "Library/Application Support/BraveSoftware", "Library/Application Support/Microsoft Edge", "Library/Application Support/Arc", "Library/Application Support/Vivaldi", "Library/Application Support/com.operasoftware.Opera", "Library/Application Support/Code/User/globalStorage", "Library/Application Support/Cursor/User/globalStorage", "Library/Application Support/com.vercel.cli", "Library/Preferences/.wrangler"]) expect(list, w).toContain(w);
    expect(list.some((x) => /1password/i.test(x))).toBe(true);
    for (const whole of [".m2", ".gradle", ".cargo", ".gitconfig"]) expect(list).not.toContain(whole);
    expect(credentialReadDeny("darwin")).not.toContain("~/.env");
    expect(credentialReadDeny("darwin")).not.toContain("~/.zsh_history");
    const claude = codeTurnSettings("/h", "darwin", [], "session", "", false, [], []);
    expect(JSON.stringify(claude)).not.toContain(".zsh_history");
  });

  it("each is none in the profile, under the home folder (both spellings), globs only where the name varies; a name Codex's builds need is not", () => {
    const { home, folder } = mkHome();
    const p = profileIn({ home, folder });
    for (const w of WANTED) expect(p.filesystem[path.join(home, w)], w).toBe("none");
    expect(p.filesystem[path.join(home, ".claude*", "**")]).toBe("none"); // a name* alone does not cover what is inside
    expect(p.filesystem[path.join(home, "Library/Cookies")]).toBe("none");
    for (const k of [".m2", ".gradle", ".cargo", ".gitconfig", ".npmrc-not"]) expect(p.filesystem[path.join(home, k)], k).not.toBe("none");
    const globs = Object.keys(p.filesystem).filter((k) => k.startsWith(home) && !k.startsWith(folder) && k.includes("*")).map((k) => path.relative(home, k));
    expect(globs.every((g) => /^\.claude\*|^\.gilb|^\.grok\*|^\.cargo\/credentials\*|^\.cache\/git|^Library\/(Group )?Containers\//.test(g))).toBe(true);
  });

  it("SEC4 M4-1: more names, and SEC5 L4-3: the shell start files too (measured: a shell still runs without them)", () => {
    const list = codexExtraDeny("darwin");
    for (const w of [".cloudflared", ".kz-std", ".gilb", ".gilb*", ".gilb*/**", ".grok*", ".grok*/**", ".zohoworkdrive", ".zsh_sessions", ".local/share/keyrings", "Library/Application Support/Claude", "Library/Application Support/Slack", "Library/Application Support/discord", "Library/Keychains"]) expect(list, w).toContain(w);
    for (const w of [".zprofile", ".zshenv", ".profile", ".bash_profile", ".bashrc", ".zlogin", ".zshrc"]) expect(list, w).toContain(w);
    const { home, folder } = mkHome();
    const p = profileIn({ home, folder });
    for (const w of [".zprofile", ".zshenv", ".profile", ".bash_profile", ".bashrc", ".zlogin", ".zshrc"]) expect(p.filesystem[path.join(home, w)], w).toBe("none");
  });

  it("SEC5 L4-2: only git's config, ignore and attributes files are read inside the denied config folder; no entry for the folder, none for credentials", () => {
    const { home, folder } = mkHome();
    const p = profileIn({ home, folder, xdgConfigHome: path.join(home, "xdg") });
    expect(p.filesystem[path.join(home, ".config")]).toBe("none");
    for (const base of [path.join(home, ".config", "git"), path.join(home, "xdg", "git")]) {
      for (const f of ["config", "ignore", "attributes"]) expect(p.filesystem[path.join(base, f)], f).toBe("read");
      expect(p.filesystem[base]).toBeUndefined();
      for (const f of ["credentials", "credentials-work", "token"]) expect(p.filesystem[path.join(base, f)], f).toBeUndefined(); // denied by the folder above
    }
    expect(profileIn({ home, folder }).filesystem[path.join(home, "xdg", "git", "config")]).toBeUndefined();
  });

  it("SEC6 L5-3: git's credential cache folders (~/.cache/git, ~/.cache/git-credential-oauth) are none, whole; pip and npm caches are not named", () => {
    const list = codexExtraDeny("darwin");
    for (const w of [".cache/git", ".cache/git/**", ".cache/git-credential-oauth", ".cache/git-credential-oauth/**"]) expect(list, w).toContain(w);
    const { home, folder } = mkHome();
    const p = profileIn({ home, folder });
    for (const w of [".cache/git", ".cache/git/**", ".cache/git-credential-oauth", ".cache/git-credential-oauth/**"]) expect(p.filesystem[path.join(home, w)], w).toBe("none");
    for (const k of [".cache/pip", ".cache", ".npm"]) expect(p.filesystem[path.join(home, k)], k).not.toBe("none");
  });

  it("a folder in a place the list names is refused, also by a glob (a folder in ~/.claude-work)", () => {
    const { home } = mkHome();
    const a = path.join(home, ".claude-work", "proj");
    const b = path.join(home, ".gilb-connector-x");
    fs.mkdirSync(a, { recursive: true });
    fs.mkdirSync(b);
    expect(profileIn({ home, folder: real(a) })).toEqual({ refused: CODEX_PROFILE_FOLDER_MSG });
    expect(profileIn({ home, folder: real(b) })).toEqual({ refused: CODEX_PROFILE_FOLDER_MSG });
    fs.mkdirSync(path.join(home, ".claudex-not-it"), { recursive: true });
    expect(profileIn({ home, folder: real(path.join(home, ".claudex-not-it")) })).toEqual({ refused: CODEX_PROFILE_FOLDER_MSG }); // .claude* is a prefix pattern: it reaches this name too
    fs.mkdirSync(path.join(home, "cl"), { recursive: true });
    expect(profileIn({ home, folder: real(path.join(home, "cl")) }).refused).toBeUndefined();
  });
});

describe.skipIf(WIN)("SEC3 L1: a path with glob characters (a backslash escape is posix only)", () => {
  it("a secret place with [ ] * ? in its name is escaped (none takes the escape), the real spelling too", () => {
    const { home, folder } = mkHome();
    const cfg = path.join(home, "cfg[1]");
    fs.mkdirSync(cfg);
    const p = profileIn({ home, folder, claudeConfigDir: cfg });
    expect(p.filesystem[`${home}/cfg\\[1\\]`]).toBe("none");
    expect(p.filesystem[cfg]).toBeUndefined(); // the raw name would be a pattern
    const odd = path.join(home, "a*b?c");
    const q = profileIn({ home, folder, claudeConfigDir: odd });
    expect(q.filesystem[`${home}/a\\*b\\?c`]).toBe("none");
  });

  it("SEC4 M3-1, SEC5 L4-1: a folder with one of [ ] { } * ? \\ \" in its path is refused with the sentence, both spellings", () => {
    const { home } = mkHome();
    for (const ch of ["[", "]", "{", "}", "*", "?", "\\", '"']) {
      const f = path.join(home, `a${ch}b`);
      fs.mkdirSync(f);
      expect(profileIn({ home, folder: f }), ch).toEqual({ refused: bridgeModule.CODEX_PROFILE_PATH_MSG });
    }
    expect(bridgeModule.CODEX_PROFILE_PATH_MSG).toBe('A Codex code turn cannot work in a folder whose path has one of [ ] { } * ? \\ " or an invisible character such as a tab in it, so it was not started. Rename the folder or use Claude Code.');
    // The other characters Codex writes into its policy were measured (0.174.0, 0.177.1): these are fine.
    for (const ch of ["'", "(", ")", ";", "$", "`", "|", "&", " ", "#", "%", "="]) {
      const f = path.join(home, `ok${ch}b`);
      fs.mkdirSync(f);
      expect(profileIn({ home, folder: real(f) }).refused, ch).toBeUndefined();
    }
    // A link whose real path is odd is refused too (as given or real).
    const odd = path.join(home, 'q"r');
    fs.mkdirSync(odd);
    fs.symlinkSync(odd, path.join(home, "plainlink"));
    expect(profileIn({ home, folder: path.join(home, "plainlink") })).toEqual({ refused: bridgeModule.CODEX_PROFILE_PATH_MSG });
    // Nested repos at odd paths need no entry any more: the patterns cover them.
    const plain = path.join(home, "plain");
    fs.mkdirSync(path.join(plain, "app", "[id]", ".git"), { recursive: true });
    const q = profileIn({ home, folder: real(plain) });
    expect(q.refused).toBeUndefined();
    expect(q.filesystem[path.join(real(plain), ".claude")]).toBe("read");
    expect(q.leftOut).toBe(0);
  });

  it("SEC4 L-1: a home folder with one of those characters refuses the code turn with its own sentence", () => {
    const { home } = mkHome();
    const odd = path.join(home, "h[1]");
    fs.mkdirSync(path.join(odd, "Proj"), { recursive: true });
    expect(profileIn({ home: odd, folder: real(path.join(odd, "Proj")), codexHome: path.join(home, ".codex") })).toEqual({ refused: bridgeModule.CODEX_PROFILE_HOME_MSG });
    const q = path.join(home, 'h"1');
    fs.mkdirSync(path.join(q, "Proj"), { recursive: true });
    expect(profileIn({ home: q, folder: real(path.join(q, "Proj")), codexHome: path.join(home, ".codex") })).toEqual({ refused: bridgeModule.CODEX_PROFILE_HOME_MSG });
    expect(codexCodeProfile({ name: "gilb_codex_code_0badc0de", platform: PLATFORM, home: [home, odd], folder: path.join(home, "Proj"), codexHome: path.join(home, ".codex") })).toEqual({ refused: bridgeModule.CODEX_PROFILE_HOME_MSG });
    expect(bridgeModule.CODEX_PROFILE_HOME_MSG).toBe("A Codex code turn cannot work for a home folder whose path has one of [ ] { } * ? \\ \" or an invisible character such as a tab in it, so it was not started. Use Claude Code.");
  });

  // S-REBUILD-2 C (HACKMAC1): a control character in a name (a tab, a newline, 0x01, 0x7f) is refused on every system, in the folder, a home and the parent of a nested tool name; a space and an emoji are not.
  for (const [plat, root, sep] of [["darwin", "/fx/home", "/"], ["linux", "/fx/home", "/"], ["win32", "C:\\fx\\home", "\\"]]) {
    it(`S-REBUILD-2 C: ${plat}: a control character in the folder, a home or a nested tool parent is refused; a space and an emoji are not`, () => {
      const call = (o) => codexCodeProfile({ name: "gilb_codex_code_0badc0de", platform: plat, home: [root], folder: root + sep + "proj", codexHome: [root + sep + ".codex"], ...o });
      for (const [label, c] of [["TAB", "\t"], ["NEWLINE", "\n"], ["0x01", "\x01"], ["0x7f", "\x7f"]]) {
        const inFolder = call({ folder: root + sep + `a${c}b` });
        expect(inFolder.refused, `${label} folder`).toContain("an invisible character such as a tab");
        expect(inFolder.refused, `${label} folder shown`).toContain(`The name is: ${root}${sep}a`);
        expect(inFolder.refused, `${label} folder not raw`).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
        expect(inFolder.refused, `${label} folder no raw newline`).not.toContain("\n");
        const inHome = call({ home: [root + sep + `h${c}1`], folder: root + sep + `h${c}1` + sep + "proj", codexHome: [root + sep + ".codex"] });
        expect(inHome.refused, `${label} home`).toContain("home folder");
        expect(inHome.refused, `${label} home`).toContain("an invisible character such as a tab");
        for (const tool of [".claude", ".git", ".mcp.json"]) {
          const n = call({ nestedTools: [`d${c}x/${tool}`] });
          expect(n.refused, `${label} nested ${tool}`).toContain("an invisible character such as a tab");
          expect(n.refused, `${label} nested ${tool} shown`).toContain("The name is: d");
          expect(n.refused, `${label} nested not raw`).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f]/);
        }
      }
      for (const c of [" ", "\u{1F600}"]) {
        expect(call({ folder: root + sep + `a${c}b` }).refused, `folder ${c}`).toBeUndefined();
        expect(call({ home: [root + sep + `h${c}1`], folder: root + sep + `h${c}1` + sep + "proj", codexHome: [root + sep + ".codex"] }).refused, `home ${c}`).toBeUndefined();
        for (const tool of [".claude", ".git", ".mcp.json"]) expect(call({ nestedTools: [`d${c}x/${tool}`] }).refused, `nested ${tool} ${c}`).toBeUndefined();
      }
    });
  }

  it("a secret place whose name Codex cannot take (a backslash and a glob character): its nearest parent is denied, and a folder in that parent is refused", () => {
    const { home, folder } = mkHome();
    const odd = path.join(home, "keys", "x\\[1]");
    const p = profileIn({ home, folder, stateDeny: [odd] });
    expect(p.filesystem[path.join(home, "keys")]).toBe("none"); // the parent without glob characters
    expect(profileIn({ home, folder, claudeConfigDir: odd.replace("keys", "Proj") })).toEqual({ refused: CODEX_PROFILE_FOLDER_MSG }); // the parent is the folder's own: refused
  });

  it.skipIf(WIN)("SEC4 M3-1: a code turn in a folder named [client] site is refused before Codex starts, with the sentence", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "[client] site"), { recursive: true }); }, workspaceRel: "[client] site" });
    const r = await code();
    expect(r.error).toEqual({ message: bridgeModule.CODEX_PROFILE_PATH_MSG });
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  it.skipIf(WIN)("a folder with a nested app/[id]/.git is refused with the odd-name sentence (S-REBUILD-2: the walk cannot name it as an exact entry, as on Linux and Windows); one with no tool name below [id] works", async () => {
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "client site", "app", "[id]", ".git"), { recursive: true }); fs.mkdirSync(path.join(d, "client site", ".git")); }, workspaceRel: "client site" });
    const r = await code();
    expect(r.error?.message).toBe(bridgeModule.CODEX_NESTED_ODD_MSG);
    await bridge.close(); bridge = undefined; await removeTestDir(dir); dir = undefined;
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "client site", "app", "[id]"), { recursive: true }); fs.mkdirSync(path.join(d, "client site", ".git")); }, workspaceRel: "client site" });
    const ok = await code();
    expect(ok.error).toBeUndefined();
    expect(ok.message.content).toBe("write it");
  });
});

describe("SEC5 way N, S-REBUILD-2: 45 nested repos are 45 exact entries (the seven patterns are gone)", () => {
  itNoWin("45 nested repos: a turn starts, the thread config has one exact entry for each (well under the cap), and no line is logged", async () => {
    await startBridge({ prepare: (d) => { for (let i = 0; i < 45; i++) fs.mkdirSync(path.join(d, "MyCode", `r${i}`, ".git"), { recursive: true }); } });
    const r = await code();
    expect(r.error).toBeUndefined();
    const p = rpcs("thread/start").at(-1).params;
    const filesystem = p.config.permissions[p.config.default_permissions].filesystem;
    expect(Object.keys(filesystem).filter((k) => /\/r\d+\/\.git$/.test(k))).toHaveLength(45);
    for (const g of NESTED7) expect(filesystem[path.join(codeFolder, ...g.split("/"))], g).toBeUndefined();
    expect(lines.some((l) => l.includes("not named"))).toBe(false);
  });
  it("codexFolderScan and the repo cap are gone", () => {
    expect(bridgeModule.codexFolderScan).toBeUndefined();
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(text).not.toContain("CODEX_PROFILE_GIT_MAX");
    expect(text).not.toContain("function codexFolderScan");
  });
});

describe("SEC3 F4: the saved always-allow words are gone", () => {
  itNoWin("no rule line in the log (a rule of the person's changes nothing: measured, real Codex 0.174.0 to 0.177.1), and the function and the note are not exported", async () => {
    expect(bridgeModule.codexSavedAllowRules).toBeUndefined();
    expect(bridgeModule.CODEX_SAVED_RULES_NOTE).toBeUndefined();
    await startBridge({ prepare: (d) => { fs.mkdirSync(path.join(d, "codex-home", "rules"), { recursive: true }); fs.writeFileSync(path.join(d, "codex-home", "rules", "default.rules"), 'prefix_rule(pattern=["touch"], decision="allow")\n'); } });
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(lines.some((l) => /always-allow|saved/.test(l))).toBe(false);
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(text).not.toContain("noteSavedCodexRules");
    expect(text).not.toContain("codexSavedAllowRules");
  });
  it("README and the change fragment do not say saved rules also apply", () => {
    const readme = fs.readFileSync(path.join(HERE, "..", "README.md"), "utf8");
    const fragment = fs.readFileSync(path.join(HERE, "..", "..", "..", "changes", "claude-code-bridge", "392-version-0.9.0.md"), "utf8");
    for (const t of [readme, fragment]) expect(t).not.toMatch(/saved always-allow|always-allow rules/i);
  });
});

describe("SEC3 L3: Windows paths with doubled backslashes", () => {
  it("codexNoPaths shortens C:\\Users\\name written with two backslashes, and the helper's did-not-start text goes through it", () => {
    expect(codexNoPaths("failed: C:\\\\Users\\\\kai\\\\AppData\\\\x and C:\\Users\\kai\\y")).toBe("failed: ~\\\\AppData\\\\x and ~\\y");
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(text).toContain("fail(`Codex did not start: ${codexNoPaths(started.error)}`.slice(0, 300))");
  });
});

describe("SEC3 M3: Codex starts in the bridge's own work folder; the chosen folder is only in the thread body", () => {
  itNoWin("the code turn, its resume and the coder helper start in the work folder and say the folder as cwd in the thread", async () => {
    await startBridge();
    const first = await code({ prompt: "one" });
    await code({ prompt: "two", sessionId: first.message.sessionId });
    const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: "x" }])).toString("base64")}`;
    await code({ helpers: { coding: "gpt-fake-a" }, prompt: call, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
    const boots = rows().filter((x) => x.event === "boot");
    expect(boots.length).toBeGreaterThanOrEqual(4);
    for (const b of boots) expect(b.cwd).toBe(real(path.join(dir, "work")));
    for (const m of ["thread/start", "thread/resume"]) for (const x of rpcs(m)) expect(x.params.cwd).toBe(codeFolder);
  });
});

describe.skipIf(WIN)("SEC5 L4-5: a folder reached through a link runs in its real path", () => {
  it("the thread's folder and the profile are the real path; the person's chosen name is only a link on disk", async () => {
    await startBridge({ workspaceLink: "chosen-link" });
    const r = await code();
    expect(r.error).toBeUndefined();
    const start = rpcs("thread/start").at(-1).params;
    expect(start.cwd).toBe(codeFolder);
    const filesystem = start.config.permissions[start.config.default_permissions].filesystem;
    expect(filesystem[path.join(codeFolder, ".claude")]).toBe("read");
    expect(Object.keys(filesystem).some((k) => k.startsWith(path.join(dir, "chosen-link")))).toBe(false);
    expect(Object.keys(start.config.projects)).toContain(codeFolder);
    expect(Object.keys(start.config.projects).some((k) => k.includes("chosen-link"))).toBe(false);
  });
});
