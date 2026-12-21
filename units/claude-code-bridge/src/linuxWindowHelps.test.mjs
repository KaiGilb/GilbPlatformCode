// @vitest-environment node
// Step 07 (GilbApp.Onboarding.Step.ConnectWindowHelps), bridge points 8 and 9 on Linux.
// 8: --install and the start warning really try bubblewrap once (harmless, stopped after a time limit), and say plainly what a block means.
// 9: after --install the message says whether the bridge really answers, or that an older bridge holds the folder or the port; --status names it.
// systemctl, hello and bwrap are stand-ins; the real cycle runs on GitHub's Ubuntu 22.04 and 24.04 (the PR notes the run).

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  LINUX_SANDBOX_BLOCKED, LINUX_SANDBOX_DOC, SANDBOX_TRIAL_ARGS, classifySandboxTrial, fetchCode, linuxStartWarningChecked, parseCli, serviceInstall, serviceStatus, trySandbox,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const posix = process.platform !== "win32";
const UNIT = "com.gilb.claude-code-bridge.service";

let home;
let unitState; // what `systemctl show` says
let mainPid;
const sc = async (args) => {
  if (args[0] === "show") return { code: 0, out: `LoadState=loaded\nActiveState=${unitState}\nMainPID=${mainPid}` };
  if (args[0] === "is-active") return { code: unitState === "active" ? 0 : 3, out: unitState };
  return { code: 0, out: "" };
};
const statePath = () => path.join(home, ".gilb-claude-code-bridge");
const writeStatus = (o) => {
  fs.mkdirSync(statePath(), { recursive: true });
  fs.writeFileSync(path.join(statePath(), "status.json"), JSON.stringify(o));
};
const deps = (extra = {}) => ({
  launchctl: async () => ({ code: 1, out: "" }), uid: 1000, home, nodePath: "/opt/node/bin/node", file: "/home/p/.gilb-claude-code-bridge.mjs",
  env: { PATH: "/usr/bin" }, platform: "linux", sleep: async () => {}, check: async () => ({ ok: true, info: { subscriptionType: "max" } }),
  systemctl: sc, missingSandboxTools: () => [], hello: async () => null, sandboxTrial: async () => ({ state: "ok" }), ...extra,
});
const install = (extra = {}) => serviceInstall(parseCli(["--install", "--claude", FAKE]), deps(extra));
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-lwh-"));
  unitState = "active";
  mainPid = 4242;
});
afterEach(() => removeTestDir(home));

/** A folder with a stand-in `bwrap` shell script. `body` is the script. */
function standIn(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-bwrap-"));
  const file = path.join(dir, "bwrap");
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return { dir, file };
}

describe("point 8: bubblewrap is tried, not only looked for", () => {
  it.skipIf(!posix)("runs the harmless command Claude Code's sandbox starts with, with no shell, and says ok when it exits 0", async () => {
    const s = standIn(`echo "$@" > "$0.args"`);
    try {
      const t = await trySandbox({ PATH: s.dir }, { platform: "linux", restricted: null });
      expect(t).toEqual({ state: "ok" });
      expect(fs.readFileSync(`${s.file}.args`, "utf8").trim()).toBe(SANDBOX_TRIAL_ARGS.join(" "));
      expect(SANDBOX_TRIAL_ARGS).toEqual(expect.arrayContaining(["--unshare-net", "--unshare-pid", "--ro-bind", "--dev", "true"]));
      expect(SANDBOX_TRIAL_ARGS.join(" ")).not.toMatch(/--bind |--setenv|rm|;/);
    } finally {
      removeTestDir(s.dir);
    }
  });
  it.skipIf(!posix)("says blocked, with the plain message, when bwrap prints the uid map error (Ubuntu's AppArmor restriction)", async () => {
    const s = standIn(`echo "bwrap: setting up uid map: Permission denied" >&2; exit 1`);
    try {
      const t = await trySandbox({ PATH: s.dir }, { platform: "linux", restricted: true });
      expect(t).toEqual({ state: "blocked", line: LINUX_SANDBOX_BLOCKED });
    } finally {
      removeTestDir(s.dir);
    }
  });
  it.skipIf(!posix)("the other error Claude Code's page names (RTM_NEWADDR) is blocked too", async () => {
    const s = standIn(`echo "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" >&2; exit 1`);
    try {
      expect((await trySandbox({ PATH: s.dir }, { platform: "linux", restricted: true })).state).toBe("blocked");
    } finally {
      removeTestDir(s.dir);
    }
  });
  it.skipIf(!posix)("another failure says it did not start, with the first line it printed, and still points at Claude Code's page", async () => {
    const s = standIn(`echo "bwrap: Can't mount proc on /newroot/proc" >&2; exit 1`);
    try {
      const t = await trySandbox({ PATH: s.dir }, { platform: "linux", restricted: true });
      expect(t.state).toBe("failed");
      expect(t.line).toContain("Code turns will stop.");
      expect(t.line).toContain("Can't mount proc on /newroot/proc");
      expect(t.line).toContain("https://code.claude.com/docs/en/sandbox-troubleshooting");
    } finally {
      removeTestDir(s.dir);
    }
  });
  it.skipIf(!posix)("a bwrap that hangs is stopped at the time limit and says nothing (unknown); it never hangs the install", async () => {
    const s = standIn(`exec /bin/sleep 30`);
    try {
      const t0 = Date.now();
      const t = await trySandbox({ PATH: s.dir }, { platform: "linux", timeoutMs: 300, restricted: null });
      expect(t).toEqual({ state: "unknown" });
      expect(Date.now() - t0).toBeLessThan(5000);
    } finally {
      removeTestDir(s.dir);
    }
  });
  it("is unknown (no trial, no message) when there is no bwrap on PATH, a relative PATH, or the system is not Linux", async () => {
    expect(await trySandbox({ PATH: "/nonexistent-dir-xyz" }, { platform: "linux", restricted: null })).toEqual({ state: "unknown" });
    expect(await trySandbox({ PATH: "relative/bin" }, { platform: "linux", restricted: null })).toEqual({ state: "unknown" });
    expect(await trySandbox({ PATH: "/usr/bin" }, { platform: "darwin" })).toEqual({ state: "unknown" });
    expect(await trySandbox({ PATH: "/usr/bin" }, { platform: "win32" })).toEqual({ state: "unknown" });
  });
  it("classifies: an error that is not the uid map error is not called blocked, and a restriction that is off is not blamed", () => {
    const base = { code: 1, timedOut: false, spawnFailed: false };
    expect(classifySandboxTrial({ ...base, text: "bwrap: setting up uid map: Permission denied" }, false).state).toBe("failed");
    expect(classifySandboxTrial({ ...base, text: "bwrap: setting up uid map: Permission denied" }, null).state).toBe("blocked");
    expect(classifySandboxTrial({ ...base, text: "" }, true).state).toBe("failed");
    expect(classifySandboxTrial({ ...base, timedOut: true, text: "" }, true).state).toBe("unknown");
  });
  it("the blocked message says what is wrong, that code turns stop and chat works, gives Claude Code's address, and never advises switching the protection off", () => {
    expect(LINUX_SANDBOX_DOC).toBe("https://code.claude.com/docs/en/sandbox-troubleshooting#apparmor-restriction-stops-bubblewrap");
    expect(LINUX_SANDBOX_BLOCKED).toContain("Code turns will stop.");
    expect(LINUX_SANDBOX_BLOCKED).toContain("Chat still works.");
    expect(LINUX_SANDBOX_BLOCKED).toContain(LINUX_SANDBOX_DOC);
    expect(LINUX_SANDBOX_BLOCKED).toContain("Do not switch the restriction off for the whole computer.");
    expect(LINUX_SANDBOX_BLOCKED).not.toMatch(/sysctl|=\s*0|disable the|turn off/i);
    expect(LINUX_SANDBOX_BLOCKED).not.toMatch(/\b\w+'(t|s|re|ll|ve|d)\b(?<!Ubuntu's)/); // no contractions (Ubuntu's is a possessive)
  });
  it("--install goes on when the sandbox is blocked, and the message carries the warning", async () => {
    const out = await install({ sandboxTrial: async () => ({ state: "blocked", line: LINUX_SANDBOX_BLOCKED }) });
    expect(out.ok).toBe(true);
    expect(out.message).toContain(`Warning: ${LINUX_SANDBOX_BLOCKED}`);
    expect(fs.existsSync(path.join(home, ".config", "systemd", "user", UNIT))).toBe(true);
  });
  it("--install says nothing about the sandbox when it starts, and goes on when the trial itself throws", async () => {
    expect((await install()).message).not.toMatch(/Warning|bubblewrap/);
    const out = await install({ sandboxTrial: async () => { throw new Error("boom"); } });
    expect(out.ok).toBe(true);
    expect(out.message).not.toMatch(/boom/);
  });
  it("--install still refuses without the two programs, before it tries anything", async () => {
    let tried = false;
    const out = await install({ missingSandboxTools: () => ["bwrap"], sandboxTrial: async () => { tried = true; return { state: "ok" }; } });
    expect(out.ok).toBe(false);
    expect(tried).toBe(false);
  });
  it("the start warning: programs missing first; else the trial; blocked and failed warn, ok and unknown are silent; not Linux is silent", async () => {
    const blocked = async () => ({ state: "blocked", line: LINUX_SANDBOX_BLOCKED });
    expect(await linuxStartWarningChecked("linux", {}, { missing: () => ["socat"], trial: blocked })).toMatch(/socat is not on this computer/);
    expect(await linuxStartWarningChecked("linux", {}, { missing: () => [], trial: blocked })).toBe(`Warning: ${LINUX_SANDBOX_BLOCKED}`);
    expect(await linuxStartWarningChecked("linux", {}, { missing: () => [], trial: async () => ({ state: "failed", line: "x" }) })).toBe("Warning: x");
    expect(await linuxStartWarningChecked("linux", {}, { missing: () => [], trial: async () => ({ state: "ok" }) })).toBeNull();
    expect(await linuxStartWarningChecked("linux", {}, { missing: () => [], trial: async () => ({ state: "unknown" }) })).toBeNull();
    expect(await linuxStartWarningChecked("linux", {}, { missing: () => [], trial: async () => { throw new Error("x"); } })).toBeNull();
    expect(await linuxStartWarningChecked("darwin", {}, { missing: () => [], trial: blocked })).toBeNull();
  });
});

describe("point 9: after --install the message says whether the bridge really answers", () => {
  it("says the Always On bridge runs and answers, when the service wrote its own good status and hello answers", async () => {
    const now = Date.now();
    const out = await install({ now: () => now, systemctl: async (a) => { if (a[0] === "enable") writeStatus({ ok: true, port: 47821, at: new Date(now + 500).toISOString(), pid: 4242, billing: "x" }); return sc(a); }, hello: async () => ({ bridge: "gilb-claude-code-bridge" }) });
    expect(out.ok).toBe(true);
    expect(out.message).toContain("Checked: the Always On bridge is running and answers on http://127.0.0.1:47821.");
  });
  it("does not say it answers when a good status is older than this install, or is another process's", async () => {
    const now = Date.now();
    writeStatus({ ok: true, port: 47821, at: new Date(now - 3600_000).toISOString(), pid: 4242, billing: "x" }); // from an earlier run
    let out = await install({ now: () => now, hello: async () => ({ bridge: "gilb-claude-code-bridge" }) });
    expect(out.message).not.toContain("Checked: the Always On bridge is running");
    expect(out.message).toContain("Not answering yet: an older bridge still answers on port 47821.");
    writeStatus({ ok: true, port: 47821, at: new Date(now + 500).toISOString(), pid: 999, billing: "x" }); // the old bridge's own status
    out = await install({ now: () => now, hello: async () => ({ bridge: "gilb-claude-code-bridge" }) });
    expect(out.message).not.toContain("Checked: the Always On bridge is running");
  });
  it("names the older bridge when it holds the state folder, and says the new one takes over within a minute after it is closed", async () => {
    const now = Date.now();
    unitState = "activating";
    mainPid = 0;
    const out = await install({ now: () => now, systemctl: async (a) => { if (a[0] === "enable") writeStatus({ ok: false, at: new Date(now + 300).toISOString(), reason: "another bridge (process 2561) is already using the state folder /home/p/.gilb-claude-code-bridge. Give this one its own --state-dir." }); return sc(a); }, hello: async () => ({ bridge: "gilb-claude-code-bridge" }) });
    expect(out.ok).toBe(true);
    expect(out.message).toContain("Not answering yet: an older bridge (process 2561) still holds this folder. The Always On bridge tries again every 30 seconds and takes over within a minute after you close the older bridge's terminal window.");
    expect(out.message).not.toContain("Checked: the Always On bridge is running");
  });
  it("a port that is taken (the unit failed, exit 98, not retried) says to close the older bridge and run --install again", async () => {
    unitState = "failed";
    mainPid = 0;
    const out = await install({ hello: async () => ({ bridge: "gilb-claude-code-bridge" }) });
    expect(out.message).toContain("Not running yet: an older bridge still answers on port 47821, so the Always On bridge could not start. Close the older bridge's terminal window, then run --install again.");
  });
  it("says it did not answer yet, and where to look, when nothing answers", async () => {
    unitState = "activating";
    mainPid = 0;
    const out = await install();
    expect(out.message).toContain("Not answering yet. Run --status in a minute to see whether the bridge came up.");
  });
  it("waits at most ten looks, one second apart, and never longer", async () => {
    const waits = [];
    unitState = "activating";
    mainPid = 0;
    await install({ sleep: async (ms) => void waits.push(ms) });
    expect(waits).toHaveLength(10);
    expect(new Set(waits)).toEqual(new Set([1000]));
  });
  it("the first line, the log, --code, --status and --uninstall lines are still there", async () => {
    const out = await install();
    expect(out.message).toContain("Always-on bridge installed (com.gilb.claude-code-bridge). It starts when you log in and restarts if it stops.");
    expect(out.message).toContain("--code");
    expect(out.message).toContain("--status");
    expect(out.message).toContain("--uninstall");
  });
});

describe("point 9: --status names the older bridge", () => {
  const holderReason = "another bridge (process 2561) is already using the state folder /home/p/.gilb-claude-code-bridge. Give this one its own --state-dir.";
  it("says waiting for the older bridge, not that the subscription check failed", async () => {
    unitState = "activating";
    mainPid = 0;
    writeStatus({ ok: false, at: "2026-12-21T12:00:00.000Z", reason: holderReason });
    await install(); // writes the unit; status.json is replaced below
    writeStatus({ ok: false, at: "2026-12-21T12:00:00.000Z", reason: holderReason });
    const out = await serviceStatus(parseCli(["--status", "--port", "59996"]), deps());
    expect(out.message).toContain("Last start: waiting since 2026-12-21T12:00:00.000Z: an older bridge (process 2561) still holds this folder.");
    expect(out.message).not.toContain("the subscription check failed");
    expect(out.message).toContain("takes over within a minute after you close the older bridge's terminal window");
    expect(out.message).toMatch(/Billing:\s+not checked yet/);
  });
  it("a real subscription failure is still reported as before", async () => {
    unitState = "activating";
    mainPid = 0;
    writeStatus({ ok: false, at: "2026-12-21T12:00:00.000Z", reason: "Claude Code is not signed in" });
    const out = await serviceStatus(parseCli(["--status", "--port", "59995"]), deps());
    expect(out.message).toContain("FAILED at 2026-12-21T12:00:00.000Z: Claude Code is not signed in");
    expect(out.message).toContain("the subscription check failed");
  });
  it("when an older bridge answers and the unit is not running, it says the answer is the older bridge and what to do", async () => {
    // a real listener on a free port stands in for the older bridge's answer
    const http = await import("node:http");
    const srv = http.createServer((_q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ bridge: "gilb-claude-code-bridge" })); });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const port = srv.address().port;
    try {
      unitState = "failed";
      mainPid = 0;
      const out = await serviceStatus(parseCli(["--status", "--port", String(port)]), deps());
      expect(out.message).toContain(`Answering:  yes, http://127.0.0.1:${port} (this is an older bridge, not the Always On bridge)`);
      expect(out.message).toContain(`Older bridge: it holds port ${port}, so the Always On bridge cannot start. Close its terminal window, then run --install again.`);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });
  it("a running Always On bridge that answers gets no older-bridge line", async () => {
    const http = await import("node:http");
    const srv = http.createServer((_q, r) => r.end("{}"));
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const port = srv.address().port;
    try {
      const out = await serviceStatus(parseCli(["--status", "--port", String(port)]), deps());
      expect(out.message).not.toContain("older bridge");
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });
});

describe("F8: --code with no bridge gives the whole line to paste", () => {
  const withToken = () => {
    fs.mkdirSync(statePath(), { recursive: true });
    fs.writeFileSync(path.join(statePath(), "control-token"), "t".repeat(64));
    writeStatus({ ok: true, port: 59990, at: "2026-12-21T12:00:00.000Z", pid: 1, billing: "x" });
  };
  it("names the --status line with the file, not only 'Try --status'", async () => {
    withToken();
    const o = parseCli(["--code", "--port", "59990"]);
    const out = await fetchCode(o, deps());
    if (/no control token/.test(out.message)) throw new Error(`the test needs the token file name: ${out.message}`);
    expect(out.ok).toBe(false);
    expect(out.message).toContain("The bridge is not answering on port 59990. Check it with: node /home/p/.gilb-claude-code-bridge.mjs --status");
    expect(out.message).not.toContain("Try --status");
  });
  it("carries --state-dir the way the install lines do", async () => {
    const sd = path.join(home, "own-state");
    fs.mkdirSync(sd, { recursive: true });
    fs.writeFileSync(path.join(sd, "control-token"), "t".repeat(64));
    fs.writeFileSync(path.join(sd, "status.json"), JSON.stringify({ ok: true, port: 59990, at: "2026-12-21T12:00:00.000Z", pid: 1, billing: "x" }));
    const out = await fetchCode(parseCli(["--code", "--port", "59990", "--state-dir", sd]), deps());
    expect(out.message).toContain(`--status --state-dir ${sd}`);
  });
});
