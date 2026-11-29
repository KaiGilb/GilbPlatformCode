// @vitest-environment node
// Where the bridge reads the update-signing key from (0.4.3, S6): by default `<real home>/.base-deploy/bridge-update-ed25519.pem`, and that folder is closed to every code turn.
// Nothing here opens, reads or stats the real key: the default path is only COMPARED (the key check is a stand-in that records the path it is asked about).
// Spec: S6 — default key path; ~/.base-deploy denied to code turns in both sandbox modes, for the sandbox AND for Claude Code's own Read and Edit tools.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, defaultSignKeyPath, codeTurnSettings, computerSandboxSettings, credentialReadDeny, credentialPlaces, fileToolDenyRules } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const GOOD = "https://app.example.test";
const HOME = "/no/such/home";
const KEY_NAME = "bridge-update-ed25519.pem";

describe("the default signing key path", () => {
  // Spec: S6 — `<home>/.base-deploy/bridge-update-ed25519.pem`
  it("is the key file under the home's .base-deploy", () => {
    expect(defaultSignKeyPath(HOME)).toBe(path.join(HOME, ".base-deploy", KEY_NAME));
    expect(defaultSignKeyPath("C:\\Users\\a")).toBe(path.join("C:\\Users\\a", ".base-deploy", KEY_NAME));
  });

  let dir;
  const bridges = [];
  afterEach(async () => { for (const b of bridges.splice(0)) await b.close(); if (dir) await removeTestDir(dir); dir = undefined; });
  /** A bridge whose signing is fully configured, with a stand-in key check that records every path it is asked about (and answers "missing", so nothing is ever opened). */
  async function run(extra = {}) {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "signkey-")));
    const home = path.join(dir, "home"); const stateDir = path.join(home, ".gilb-claude-code-bridge"); const ws = path.join(home, "Code");
    fs.mkdirSync(stateDir, { recursive: true }); fs.mkdirSync(path.join(ws, "p1"), { recursive: true });
    const asked = [];
    const b = createBridge({
      port: 0, claudeBin: FAKE, allowedOrigins: [GOOD], workDir: path.join(dir, "work"), home, workspace: fs.realpathSync.native(ws), stateDir, codePlatform: "darwin",
      codeEnvExtraPrefixes: ["FAKE_"], env: { ...process.env, FAKE_CLAUDE_LOG: path.join(dir, "claude.log") }, sandboxWritableAreas: [], shipOrigin: GOOD, signProjects: ["p1"],
      updateDeps: { keys: [{ id: "bu1", key: "A".repeat(43) + "=" }], origin: GOOD }, signRemote: "https://repo.example.test/a.git", signPlatformRemote: "https://platform.example.test/c.git", signGitPath: "/usr/bin/git", signLiveUrl: "https://live.example.test/s.json",
      signOps: { signKindOffered: () => ({ offered: true }), keyFileCheck: (f) => { asked.push(f); return { ok: false, reason: "missing" }; } }, ...extra,
    });
    bridges.push(b); await b.start();
    const base = `http://127.0.0.1:${b.port}`;
    const pair = await (await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: GOOD }, body: JSON.stringify({ code: b.pairingCode }) })).json();
    const hdr = { "content-type": "application/json", "x-bridge-secret": pair.secret, origin: GOOD };
    // One code turn that calls a tool makes the bridge work out which action kinds it may offer: that asks the key check.
    await fetch(`${base}/v1/turn`, { method: "POST", headers: hdr, body: JSON.stringify({ system: "s", prompt: `REQACT:${JSON.stringify([{ tool: "action_status", arguments: { requestId: "0".repeat(24) } }])}`, mode: "code", project: "p1" }) }).then((r) => r.text());
    return asked;
  }
  // Spec: S6 — without signKeyPath the bridge asks about the real home's key file, and about nothing else
  it("the bridge looks for the key at <os.userInfo().homedir>/.base-deploy/bridge-update-ed25519.pem unless the host names another place", async () => {
    expect(new Set(await run())).toEqual(new Set([path.join(os.userInfo().homedir, ".base-deploy", KEY_NAME)]));
  });
  it("the host's signKeyPath wins", async () => {
    const asked = await run({ signKeyPath: "/host/chosen/key.pem" });
    expect(new Set(asked)).toEqual(new Set(["/host/chosen/key.pem"]));
  });
});

describe("~/.base-deploy is closed to every code turn", () => {
  const places = (platform) => credentialPlaces(HOME, platform);
  // Spec: S6 — folder mode and full-access mode, sandbox denyRead and the file tools' Read/Edit rules, the folder and everything in it
  it.each(["darwin", "linux", "win32"])("the credential list names it (%s)", (platform) => {
    expect(credentialReadDeny(platform)).toContain("~/.base-deploy");
    expect(places(platform)).toContain(path.join(HOME, ".base-deploy"));
  });
  it.each(["darwin", "linux"])("folder mode (%s): the sandbox denyRead and the Read and Edit rules (the folder and below it)", (platform) => {
    const s = codeTurnSettings(HOME, platform);
    expect(s.sandbox.filesystem.denyRead).toContain("~/.base-deploy");
    const deny = s.permissions.deny;
    const dir = path.join(HOME, ".base-deploy");
    for (const rule of [`Read(/${dir})`, `Read(/${dir}/**)`, `Edit(/${dir})`, `Edit(/${dir}/**)`]) expect(deny, rule).toContain(rule);
  });
  it.each(["darwin", "linux"])("full-access mode (%s): the sandbox denyRead and the Read and Edit rules", (platform) => {
    const s = computerSandboxSettings(HOME, `${HOME}/Code`, [`${HOME}/.ssh`], [], [], "", platform);
    const dir = path.join(HOME, ".base-deploy");
    expect(s.sandbox.filesystem.denyRead).toContain(dir);
    for (const rule of [`Read(/${dir})`, `Read(/${dir}/**)`, `Edit(/${dir})`, `Edit(/${dir}/**)`]) expect(s.permissions.deny, rule).toContain(rule);
  });
  it("the rule helper writes both the folder and what is in it, for Read and for Edit", () => {
    // The bridge writes `/` + the host's own path (path.join), as every other Read rule does (lockKeys.test.mjs); a literal "/" in the expectation broke on Windows.
    const dir0 = path.join(HOME, ".base-deploy");
    expect(fileToolDenyRules([path.join(HOME, ".base-deploy")]).slice(0, 4)).toEqual([`Read(/${dir0})`, `Read(/${dir0}/**)`, `Edit(/${dir0})`, `Edit(/${dir0}/**)`]);
  });
});
