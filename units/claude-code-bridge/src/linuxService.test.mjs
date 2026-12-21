// @vitest-environment node
// Linux Always On: the systemd user unit, --install / --uninstall / --status, the sandbox program check and the sandbox start message.
// systemctl and the PATH look-up are stand-ins (no real systemd in unit tests); the real cycle is a manual run on a Linux PC, noted in the PR.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_LABEL, EXIT_PORT_IN_USE, LINUX_SANDBOX_FIX, UPDATE_EXIT_CODE, buildSystemdUnit, isSupervised, linuxSandboxMissingLine, linuxStartWarning,
  missingSandboxTools, parseCli, sandboxStartMessage, serviceInstall, serviceStatus, serviceUninstall,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const FIX = "sudo apt-get install -y bubblewrap socat";
/** A word as the unit writes it on an ExecStart line: quoted, backslashes doubled (a Windows host's paths carry backslashes). */
const q = (t) => `"${t.replace(/\\/g, "\\\\")}"`;

let home;
let calls;
let active;
let sessionOk;
const systemctl = async (args) => {
  calls.push(args);
  if (!sessionOk) return { code: args[0] === "show-environment" ? 1 : 1, out: "Failed to connect to bus: No medium found" };
  if (args[0] === "is-active") return { code: active ? 0 : 3, out: active ? "active" : "inactive" };
  if (args[0] === "enable") active = true;
  if (args[0] === "disable") active = false;
  if (args[0] === "show") return { code: 0, out: `LoadState=loaded\nActiveState=${active ? "active" : "inactive"}\nMainPID=${active ? 4242 : 0}` };
  return { code: 0, out: "" };
};
const deps = (extra = {}) => ({
  launchctl: async () => ({ code: 1, out: "launchctl must not be used on Linux" }),
  uid: 1000,
  home,
  nodePath: "/opt/node/bin/node",
  file: "/home/p/.gilb-claude-code-bridge.mjs",
  env: { PATH: "/usr/bin" },
  platform: "linux",
  sleep: async () => {},
  check: async () => ({ ok: true, info: { subscriptionType: "max" } }),
  systemctl,
  missingSandboxTools: () => [],
  hello: async () => null, // never the real port: the real bridge of the person may be running there
  sandboxTrial: async () => ({ state: "ok" }),
  ...extra,
});
const unitPath = () => path.join(home, ".config", "systemd", "user", "com.gilb.claude-code-bridge.service");
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-linux-"));
  calls = [];
  active = false;
  sessionOk = true;
});
afterEach(() => removeTestDir(home));

describe("buildSystemdUnit", () => {
  const unit = (o = {}) => buildSystemdUnit({ label: DEFAULT_LABEL, node: "/opt/node/bin/node", file: "/home/p/a b.mjs", args: ["--port", "47821", "--claude", "/home/p/.local/bin/claude"], pathEnv: "/a:/b", logFile: "/home/p/.gilb-claude-code-bridge/bridge-service.log", workDir: "/home/p/.gilb-claude-code-bridge", ...o });
  it("runs node on the bridge file with the recorded args, is supervised, restarts always, and starts at login", () => {
    const x = unit();
    expect(x).toContain('ExecStart="/opt/node/bin/node" "/home/p/a b.mjs" "--port" "47821" "--claude" "/home/p/.local/bin/claude"');
    expect(x).toContain("Environment=GILB_BRIDGE_SUPERVISED=1");
    expect(x).toContain('Environment="PATH=/a:/b"');
    expect(x).toMatch(/^Restart=always$/m);
    expect(x).toMatch(/^RestartSec=30$/m); // like the Mac (30 s); the exit 75 after an update also waits this long
    expect(x).toMatch(/^StartLimitIntervalSec=0$/m); // systemd never gives up on a bridge that keeps stopping
    expect(x).toContain(`RestartPreventExitStatus=${EXIT_PORT_IN_USE}`); // a taken port is not retried in a loop
    expect(x).toMatch(/^WantedBy=default\.target$/m);
    expect(x).toContain("StandardOutput=append:/home/p/.gilb-claude-code-bridge/bridge-service.log");
    expect(x).not.toMatch(/ANTHROPIC|API_KEY|sudo/);
  });
  it("UPDATE_EXIT_CODE is an exit that Restart=always restarts, and the unit's variable makes the bridge supervised", () => {
    expect(UPDATE_EXIT_CODE).toBe(75);
    expect(UPDATE_EXIT_CODE).not.toBe(EXIT_PORT_IN_USE);
    expect(isSupervised({ GILB_BRIDGE_SUPERVISED: "1" }, { label: DEFAULT_LABEL, supervisorJson: null, now: 1, pid: 1 })).toBe(true);
  });
  it("makes quotes, backslashes, percent signs and dollar signs in a path literal, and refuses a line break", () => {
    const x = unit({ file: '/h/we"ird\\%$x.mjs' });
    expect(x).toContain('"/h/we\\"ird\\\\%%$$x.mjs"');
    expect(() => unit({ file: "/h/a\nExecStartPre=rm" })).toThrow(/control character/);
  });
});

describe("--install on Linux", () => {
  it("writes the unit with absolute paths, reloads, enables and starts it, and says so like the Mac", async () => {
    const out = await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps());
    expect(out.ok).toBe(true);
    expect(out.message).toContain("Always-on bridge installed (com.gilb.claude-code-bridge). It starts when you log in and restarts if it stops.");
    expect(out.message).toContain("--code");
    const x = fs.readFileSync(unitPath(), "utf8");
    expect(x).toContain('"/opt/node/bin/node" "/home/p/.gilb-claude-code-bridge.mjs" "--port" "47821"');
    expect(x).toContain(`"--claude" ${q(FAKE)}`);
    expect(x).toContain(`"--state-dir" ${q(path.join(home, ".gilb-claude-code-bridge"))}`);
    expect(x).toMatch(/^Environment="PATH=[^"]*"$/m);
    expect(x).toContain(q(path.dirname(FAKE)).slice(1, -1)); // the folder of claude is on the unit's PATH
    expect(x).toContain(q(path.join(home, ".local", "bin")).slice(1, -1));
    expect(x).toContain("/opt/node/bin");
    expect(calls.filter((c) => c[0] !== "show").map((c) => c.join(" "))).toEqual(["show-environment", "is-active com.gilb.claude-code-bridge.service", "daemon-reload", "enable --now com.gilb.claude-code-bridge.service"]);
    expect(calls.flat()).not.toContain("sudo");
    if (process.platform !== "win32") {
      expect(fs.statSync(path.join(home, ".gilb-claude-code-bridge", "bridge-service.log")).mode & 0o077).toBe(0);
      expect(fs.statSync(path.join(home, ".gilb-claude-code-bridge")).mode & 0o077).toBe(0);
    }
  });
  it("records the same extra arguments the Mac install does (origins, workspace, no-web, diag)", async () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-linux-ws-"));
    try {
      const out = await serviceInstall(parseCli(["--install", "--claude", FAKE, "--allow-origin", "https://app.example.com", "--workspace", ws, "--no-web", "--diag"]), deps());
      expect(out.ok, out.message).toBe(true);
      const x = fs.readFileSync(unitPath(), "utf8");
      expect(x).toContain('"--allow-origin" "https://app.example.com"');
      expect(x).toContain(`"--workspace" ${q(ws)}`);
      expect(x).toContain('"--no-web" "--diag"');
    } finally {
      removeTestDir(ws);
    }
  });
  it("installing again restarts a copy that already runs, so the new arguments apply", async () => {
    await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps());
    calls = [];
    await serviceInstall(parseCli(["--install", "--claude", FAKE, "--port", "47999"]), deps());
    expect(calls.filter((c) => c[0] !== "show").map((c) => c.join(" "))).toEqual(["show-environment", "is-active com.gilb.claude-code-bridge.service", "daemon-reload", "enable --now com.gilb.claude-code-bridge.service", "restart com.gilb.claude-code-bridge.service"]);
    expect(fs.readFileSync(unitPath(), "utf8")).toContain('"--port" "47999"');
  });
  it("refuses, and writes nothing, until bubblewrap and socat are there; the line names the fix", async () => {
    const out = await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps({ missingSandboxTools: () => ["bwrap", "socat"] }));
    expect(out.ok).toBe(false);
    expect(out.message).toContain(FIX);
    expect(out.message).toMatch(/other Linux systems install the same two programs/);
    expect(fs.existsSync(unitPath())).toBe(false);
    expect(calls).toEqual([]);
    const one = await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps({ missingSandboxTools: () => ["socat"] }));
    expect(one.ok).toBe(false);
    expect(one.message).toMatch(/socat is not on this computer/);
  });
  it("without a systemd user session it refuses in plain words, points at Option One Session, and writes nothing", async () => {
    sessionOk = false;
    const out = await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps());
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/Option One Session/);
    expect(out.message).toMatch(/systemd user session/);
    expect(fs.existsSync(unitPath())).toBe(false);
    expect(fs.existsSync(path.join(home, ".gilb-claude-code-bridge"))).toBe(false);
  });
  it("a systemctl that is missing (code 127) is the same refusal", async () => {
    const out = await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps({ systemctl: async () => ({ code: 127, out: "" }) }));
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/Option One Session/);
  });
  it("an enable that fails is reported with its reason and the Option One Session pointer", async () => {
    const out = await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps({ systemctl: async (a) => (a[0] === "enable" ? { code: 1, out: "Failed to enable unit: boom" } : { code: a[0] === "is-active" ? 3 : 0, out: "" }) }));
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/boom/);
    expect(out.message).toMatch(/Option One Session/);
  });
  it("still refuses a failed subscription check, a wildcard origin and a bad label, and never calls systemctl then", async () => {
    expect((await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps({ check: async () => ({ ok: false, reason: "not logged in" }) }))).ok).toBe(false);
    expect((await serviceInstall(parseCli(["--install", "--claude", FAKE, "--allow-origin", "*"]), deps())).ok).toBe(false);
    expect((await serviceInstall({ ...parseCli(["--install", "--claude", FAKE]), label: "../x" }, deps())).ok).toBe(false);
    expect(calls).toEqual([]);
  });
  it("other systems (not macOS, Linux or Windows) are still refused", async () => {
    expect((await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps({ platform: "freebsd" }))).message).toMatch(/macOS, Linux and Windows only/);
  });
});

describe("--uninstall and --status on Linux", () => {
  it("--uninstall disables and stops the unit and removes the file; a second time says it was not installed", async () => {
    await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps());
    calls = [];
    const out = await serviceUninstall(parseCli(["--uninstall"]), deps());
    expect(out.message).toMatch(/Removed com.gilb.claude-code-bridge/);
    expect(calls[0]).toEqual(["disable", "--now", "com.gilb.claude-code-bridge.service"]);
    expect(fs.existsSync(unitPath())).toBe(false);
    const again = await serviceUninstall(parseCli(["--uninstall"]), deps({ systemctl: async () => ({ code: 1, out: "not loaded" }) }));
    expect(again.message).toMatch(/not installed/);
  });
  it("--status shows installed, loaded and running with the pid, the last start and the log", async () => {
    await serviceInstall(parseCli(["--install", "--claude", FAKE]), deps());
    const out = await serviceStatus(parseCli(["--status", "--port", "59998"]), deps());
    expect(out.message).toMatch(/Installed:\s+yes/);
    expect(out.message).toContain("Loaded:     yes, running (pid 4242)");
    expect(out.message).toMatch(/Last start: none recorded/);
    expect(out.message).toMatch(/Answering:\s+no \(port 59998\)/);
    expect(out.message).toContain("bridge-service.log");
  });
  it("--status says no when nothing is installed", async () => {
    const out = await serviceStatus(parseCli(["--status", "--port", "59997"]), deps({ systemctl: async () => ({ code: 4, out: "" }) }));
    expect(out.message).toMatch(/Installed:\s+no/);
    expect(out.message).toMatch(/Loaded:\s+no/);
  });
});

describe("the sandbox programs", () => {
  it("missingSandboxTools lists what is not an executable in a PATH folder", () => {
    const has = new Set(["/usr/bin/bwrap"]);
    const isExec = (f) => has.has(f);
    expect(missingSandboxTools({ PATH: "/usr/bin:/bin" }, isExec)).toEqual(["socat"]);
    expect(missingSandboxTools({ PATH: "/bin" }, isExec)).toEqual(["bwrap", "socat"]);
    has.add("/usr/local/bin/socat");
    expect(missingSandboxTools({ PATH: "/usr/bin:/usr/local/bin" }, isExec)).toEqual([]);
    expect(missingSandboxTools({}, isExec)).toEqual(["bwrap", "socat"]);
    expect(missingSandboxTools({ PATH: "relative/bin" }, isExec)).toEqual(["bwrap", "socat"]); // a relative PATH entry does not count
  });
  it("the one line names the fix and says other systems install the same two programs", () => {
    expect(LINUX_SANDBOX_FIX).toBe(FIX);
    const line = linuxSandboxMissingLine(["bwrap", "socat"]);
    expect(line).toContain(FIX);
    expect(line).toMatch(/other Linux systems install the same two programs/);
    expect(line.split("\n")).toHaveLength(1);
  });
  it("at start: a warning on Linux when one is missing, nothing on Linux when both are there, nothing on other systems", () => {
    expect(linuxStartWarning("linux", {}, () => ["bwrap"])).toContain(FIX);
    expect(linuxStartWarning("linux", {}, () => ["bwrap"])).toMatch(/Chat without code turns works/);
    expect(linuxStartWarning("linux", {}, () => [])).toBeNull();
    expect(linuxStartWarning("darwin", {}, () => ["bwrap"])).toBeNull();
    expect(linuxStartWarning("win32", {}, () => ["bwrap"])).toBeNull();
  });
  it("a code turn that cannot start its sandbox adds the fix line on Linux and changes nothing on macOS or Windows", () => {
    const last = "Refusing to start without a working sandbox (see sandbox.failIfUnavailable).";
    const lin = sandboxStartMessage("linux", last);
    expect(lin).toMatch(/^Claude Code could not start its sandbox on this computer, so the code turn was stopped\. Refusing to start/);
    expect(lin).toContain(FIX);
    expect(sandboxStartMessage("darwin", last)).toBe(`Claude Code could not start its sandbox on this computer, so the code turn was stopped. ${last}`);
    expect(sandboxStartMessage("win32", "")).toBe("Claude Code could not start its sandbox on this computer, so the code turn was stopped.");
  });
});
