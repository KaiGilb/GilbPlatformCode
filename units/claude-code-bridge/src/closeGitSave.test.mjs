// @vitest-environment node
// GitHubSync Step 1, CI Windows run 46669382217 (turns.test): "EBUSY: resource busy or locked, rmdir '...\bridge-turns-...\git-private'".
// Cause: every git of a save runs with the bridge's private folder (git-private) as its working directory, and Windows will not remove a folder that
// is some process's working directory. A stopped code turn runs its git save AFTER its child is gone, and close() did not wait for it, so the save's git
// was still running when the test removed the folder. close() now waits for the code turns to finish their save (and ends any git left after 5 s).
// This test makes that visible on any system with a shell: a stand-in git (a script that logs its start and its end and runs the real git) and a stand-in
// process list, so it needs no process listing. No port is used by the test itself except the bridge's own on 127.0.0.1.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60000, hookTimeout: 30000 });
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const posix = process.platform !== "win32";

let dir;
afterEach(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  dir = undefined;
});

describe("close() and the git save of a stopped code turn", () => {
  // Spec: Step 1 (automatic local commit), P.Turn.NoDelay / close: when close() returns, no git of the save is running and the private folder can be removed (Windows EBUSY on git-private).
  // POSIX only (the stand-in git is a shell script); named residual: the Windows effect itself (a live git holds its working directory) is checked by turns.test on CI.
  it.skipIf(!posix)("every git the stopped turn's save started has ended when close() returns, and git-private can be removed at once", async () => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-turns-")));
    const log = path.join(dir, "git.log");
    fs.writeFileSync(log, "");
    const realGit = execFileSync("/usr/bin/env", ["which", "git"], { encoding: "utf8" }).trim();
    const wrapper = path.join(dir, "git-wrapper.sh");
    fs.writeFileSync(wrapper, `#!/bin/sh\necho "$$ start" >> "${log}"\nsleep 0.08\n"${realGit}" "$@"\nrc=$?\necho "$$ end" >> "${log}"\nexit $rc\n`, { mode: 0o755 });
    const ws = path.join(dir, "MyCode");
    fs.mkdirSync(path.join(ws, "alpha"), { recursive: true });
    const bridge = createBridge({
      port: 0, claudeBin: FAKE, allowedOrigins: ["http://localhost:5197"], workDir: path.join(dir, "work"), home: dir,
      codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", workspace: ws, gitBin: wrapper,
      procList: async () => [], procListSync: () => [],
      env: { ...process.env, FAKE_CLAUDE_LOG: path.join(dir, "claude.log") },
    });
    await bridge.start();
    const base = `http://127.0.0.1:${bridge.port}`;
    const post = (route, secret, body) => fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-bridge-secret": secret } : {}) }, body: JSON.stringify(body) });
    const secret = (await (await post("/v1/pair", "", { code: bridge.pairingCode })).json()).secret;
    // 0.8.6: git save is off until the person turns it on, and this test is about the save that runs.
    expect((await (await post("/v1/git/sync", secret, { sync: true })).json()).sync).toBe(true);
    const ctl = new AbortController();
    const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "s", tools: [], prompt: "CODEWRITE HOLDAFTER", mode: "code" }) });
    expect(res.status).toBe(200);
    res.body.getReader().read().catch(() => undefined);
    let wrote = false;
    for (let i = 0; i < 400 && !wrote; i++) {
      const j = await (await post("/v1/turns", secret, {})).json();
      wrote = Boolean(j.turns.find((t) => t.toolCalls === 1)); // the stand-in has written hello.txt: the turn will have changes to save
      if (!wrote) await new Promise((r) => setTimeout(r, 25));
    }
    expect(wrote, "the code turn wrote its file").toBe(true);
    ctl.abort();
    await bridge.close();
    const lines = fs.readFileSync(log, "utf8").split("\n").filter(Boolean);
    const starts = lines.filter((l) => l.endsWith(" start")).length;
    const ends = lines.filter((l) => l.endsWith(" end")).length;
    expect(starts, "the save ran git (a save of one new file starts several)").toBeGreaterThanOrEqual(5);
    expect(ends, `git starts ${starts}, ends ${ends} when close() returned`).toBe(starts);
    // Nothing runs in the private folder now: it can be removed at once, the way the Windows test teardown does.
    expect(() => fs.rmSync(path.join(dir, "git-private"), { recursive: true })).not.toThrow();
    // And the save did commit hello.txt (it was not cut short).
    expect(execFileSync(realGit, ["-C", path.join(ws, "alpha").replace(/alpha$/, ""), "log", "--oneline"], { encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } }).trim().length).toBeGreaterThan(0);
  });
});
