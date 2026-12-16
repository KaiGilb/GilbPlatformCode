// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRIDGE_FILE_NAME as PLUGIN_NAME } from "@kaigilb/gilbplatformcode-claude-code-bridge/vite";
import { BRIDGE_FILE_NAME, GILBAPP_BRIDGE, bridgeCommands, bridgeIdentity } from "./commands";

describe("commands and the Vite plugin agree", () => {
  it("serve and download the same file name", () => {
    expect(PLUGIN_NAME).toBe(BRIDGE_FILE_NAME);
    expect(bridgeCommands({ origin: "https://a.example" }).start).toContain(`/${PLUGIN_NAME} `);
  });
});

describe("Windows PowerShell commands", () => {
  const o = { origin: "https://app.example.com", basePath: "/app/" };
  const url = "https://app.example.com/app/claude-code-bridge.mjs";
  it("are the exact strings (curl.exe, ; if ($?), $HOME)", () => {
    const w = bridgeCommands(o).windows;
    expect(w.start).toBe(`curl.exe -fsSL ${url} -o "$HOME\\.gilb-claude-code-bridge.mjs"; if ($?) { node "$HOME\\.gilb-claude-code-bridge.mjs" }`);
    expect(w.install).toBe(`curl.exe -fsSL ${url} -o "$HOME\\.gilb-claude-code-bridge.mjs"; if ($?) { node "$HOME\\.gilb-claude-code-bridge.mjs" --install }`);
    expect(w.code).toBe('node "$HOME\\.gilb-claude-code-bridge.mjs" --code');
  });
  it("carry --allow-origin unquoted, and never use && or the curl alias", () => {
    const w = bridgeCommands({ ...o, appId: "gilbapp", allowOrigin: "https://app.example.com/x" }).windows;
    expect(w.start).toMatch(/node "\$HOME\\\.gilb-claude-code-bridge\.mjs" --allow-origin https:\/\/app\.example\.com \}$/);
    expect(w.install).toMatch(/ --install --allow-origin https:\/\/app\.example\.com \}$/);
    for (const c of Object.values(w)) {
      expect(c).not.toContain("&&");
      expect(c).not.toMatch(/(^|\s)curl\s/);
    }
  });
  it("leave the Mac lines unchanged", () => {
    const m = bridgeCommands({ ...o, appId: "gilbapp", allowOrigin: "https://app.example.com" });
    expect(m.start).toBe(`curl -fsSL ${url} -o ~/.gilb-claude-code-bridge.mjs && node ~/.gilb-claude-code-bridge.mjs --allow-origin https://app.example.com`);
    expect(m.install).toBe(`curl -fsSL ${url} -o ~/.gilb-claude-code-bridge.mjs && node ~/.gilb-claude-code-bridge.mjs --install --allow-origin https://app.example.com`);
    expect(m.code).toBe("node ~/.gilb-claude-code-bridge.mjs --code");
  });
});

// GILBAPP PIN. GilbApp calls `bridgeCommands({ origin, basePath })` (src/lib/base/claudeCodeBridge.ts, bridgeCommandsFor). Its file, port, state folder,
// label and every pasted line must stay exactly what they were before 0.6.2. If one of these fails, GilbApp's bridge would change under its users.
describe("GilbApp's own bridge is pinned (what GilbApp's call keeps producing)", () => {
  const gilbApp = { origin: "https://gilb.com", basePath: "/app/" };
  const url = "https://gilb.com/app/claude-code-bridge.mjs";
  it("the four values", () => {
    expect(GILBAPP_BRIDGE).toEqual({ fileName: ".gilb-claude-code-bridge.mjs", port: 47821, stateDirName: ".gilb-claude-code-bridge", label: "com.gilb.claude-code-bridge" });
    for (const opts of [gilbApp, { ...gilbApp, appId: "gilbapp" }]) {
      expect(bridgeIdentity(opts)).toMatchObject({
        gilbApp: true,
        fileName: ".gilb-claude-code-bridge.mjs",
        port: 47821,
        stateDirName: ".gilb-claude-code-bridge",
        label: "com.gilb.claude-code-bridge",
        localPath: "~/.gilb-claude-code-bridge.mjs",
      });
    }
  });
  it("the four values are the bridge's own defaults (what the bridge runs with when --port, --state-dir and --label are left out)", () => {
    const bridge = readFileSync(new URL("../../claude-code-bridge/src/bridge.ts", import.meta.url), "utf8");
    expect(bridge).toContain(`export const DEFAULT_PORT = ${GILBAPP_BRIDGE.port};`);
    expect(bridge).toContain(`export const DEFAULT_LABEL = "${GILBAPP_BRIDGE.label}";`);
    expect(bridge).toContain(`path.join(os.homedir(), "${GILBAPP_BRIDGE.stateDirName}", "work")`);
  });
  it("every pasted line, Mac and Windows, with no --port, --state-dir or --label", () => {
    for (const opts of [gilbApp, { ...gilbApp, appId: "gilbapp" }]) {
      const c = bridgeCommands(opts);
      expect(c.start).toBe(`curl -fsSL ${url} -o ~/.gilb-claude-code-bridge.mjs && node ~/.gilb-claude-code-bridge.mjs`);
      expect(c.install).toBe(`curl -fsSL ${url} -o ~/.gilb-claude-code-bridge.mjs && node ~/.gilb-claude-code-bridge.mjs --install`);
      expect(c.code).toBe("node ~/.gilb-claude-code-bridge.mjs --code");
      expect(c.windows.start).toBe(`curl.exe -fsSL ${url} -o "$HOME\\.gilb-claude-code-bridge.mjs"; if ($?) { node "$HOME\\.gilb-claude-code-bridge.mjs" }`);
      expect(c.windows.install).toBe(`curl.exe -fsSL ${url} -o "$HOME\\.gilb-claude-code-bridge.mjs"; if ($?) { node "$HOME\\.gilb-claude-code-bridge.mjs" --install }`);
      expect(c.windows.code).toBe('node "$HOME\\.gilb-claude-code-bridge.mjs" --code');
    }
  });
  it("GilbApp's local and dev origins give the same lines", () => {
    expect(bridgeCommands({ origin: "http://localhost:5197", basePath: "/app/" }).install).toContain("-o ~/.gilb-claude-code-bridge.mjs && node ~/.gilb-claude-code-bridge.mjs --install");
  });
});

describe("another app gets its own bridge", () => {
  const o = { origin: "https://testbot.example.com", basePath: "/", allowOrigin: "https://testbot.example.com", appId: "testbot" };
  it("its own file, state folder, label and a port that is not GilbApp's", () => {
    const id = bridgeIdentity(o);
    expect(id).toMatchObject({
      appId: "testbot",
      gilbApp: false,
      fileName: ".testbot-claude-code-bridge.mjs",
      stateDirName: ".testbot-claude-code-bridge",
      label: "com.gilb.testbot-claude-code-bridge",
      localPath: "~/.testbot-claude-code-bridge.mjs",
    });
    expect(id.port).toBeGreaterThanOrEqual(47900);
    expect(id.port).toBeLessThan(48900);
    expect(bridgeIdentity(o).port).toBe(id.port); // the same id, the same port, every time
    expect(bridgeIdentity({ appId: "other" }).port).not.toBe(47821);
  });
  it("the lines carry the app's own file, port, state folder and label, and never GilbApp's", () => {
    const c = bridgeCommands(o);
    const port = c.identity.port;
    const url = "https://testbot.example.com/claude-code-bridge.mjs";
    expect(c.start).toBe(`curl -fsSL ${url} -o ~/.testbot-claude-code-bridge.mjs && node ~/.testbot-claude-code-bridge.mjs --port ${port} --state-dir ~/.testbot-claude-code-bridge --allow-origin https://testbot.example.com`);
    expect(c.install).toBe(`curl -fsSL ${url} -o ~/.testbot-claude-code-bridge.mjs && node ~/.testbot-claude-code-bridge.mjs --install --port ${port} --state-dir ~/.testbot-claude-code-bridge --label com.gilb.testbot-claude-code-bridge --allow-origin https://testbot.example.com`);
    expect(c.code).toBe(`node ~/.testbot-claude-code-bridge.mjs --code --port ${port} --state-dir ~/.testbot-claude-code-bridge`);
    expect(c.windows.install).toBe(`curl.exe -fsSL ${url} -o "$HOME\\.testbot-claude-code-bridge.mjs"; if ($?) { node "$HOME\\.testbot-claude-code-bridge.mjs" --install --port ${port} --state-dir "$HOME\\.testbot-claude-code-bridge" --label com.gilb.testbot-claude-code-bridge --allow-origin https://testbot.example.com }`);
    for (const line of [c.start, c.install, c.code, c.windows.start, c.windows.install, c.windows.code]) {
      expect(line).not.toContain(".gilb-claude-code-bridge");
      expect(line).not.toContain("47821");
      expect(line).not.toContain("com.gilb.claude-code-bridge");
    }
  });
  it("an app that gives allowOrigin and no appId gets an id from the host, never GilbApp's bridge", () => {
    const c = bridgeCommands({ origin: "https://app.example.com", allowOrigin: "https://app.example.com" });
    expect(c.identity.appId).toBe("app-example-com");
    expect(c.start).toContain("-o ~/.app-example-com-claude-code-bridge.mjs");
    expect(c.start).not.toContain(".gilb-claude-code-bridge");
    expect(bridgeIdentity({ allowOrigin: "http://localhost:5274" }).appId).toBe("localhost-5274");
    expect(bridgeIdentity({ allowOrigin: "https://1app.example.com" }).appId).toBe("app-1app-example-com");
  });
  it("may name its own values, and may not name GilbApp's", () => {
    expect(bridgeIdentity({ appId: "testbot", fileName: ".testbot-bridge.mjs", port: 47831, stateDirName: ".testbot-bridge", label: "com.gilb.testbot-bridge" })).toMatchObject({
      fileName: ".testbot-bridge.mjs",
      port: 47831,
      stateDirName: ".testbot-bridge",
      label: "com.gilb.testbot-bridge",
    });
    expect(() => bridgeIdentity({ appId: "testbot", fileName: GILBAPP_BRIDGE.fileName })).toThrow(/GilbApp's own/);
    expect(() => bridgeIdentity({ appId: "testbot", port: 47821 })).toThrow(/GilbApp's own/);
    expect(() => bridgeIdentity({ appId: "testbot", stateDirName: GILBAPP_BRIDGE.stateDirName })).toThrow(/GilbApp's own/);
    expect(() => bridgeIdentity({ appId: "testbot", label: GILBAPP_BRIDGE.label })).toThrow(/GilbApp's own/);
  });
  it("refuses a value that could carry shell syntax or is out of range", () => {
    expect(() => bridgeIdentity({ appId: "Test Bot" })).toThrow(/appId/);
    expect(() => bridgeIdentity({ appId: "a;b" })).toThrow(/appId/);
    expect(() => bridgeIdentity({ appId: "testbot", fileName: "x; rm -rf ~.mjs" })).toThrow(/fileName/);
    expect(() => bridgeIdentity({ appId: "testbot", fileName: "../x.mjs" })).toThrow(/fileName/);
    expect(() => bridgeIdentity({ appId: "testbot", stateDirName: "a b" })).toThrow(/stateDirName/);
    expect(() => bridgeIdentity({ appId: "testbot", label: "a b" })).toThrow(/label/);
    expect(() => bridgeIdentity({ appId: "testbot", port: 80 })).toThrow(/port/);
    expect(() => bridgeIdentity({ appId: "testbot", port: 1.5 })).toThrow(/port/);
  });
});
