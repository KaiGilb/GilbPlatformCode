// @vitest-environment node
// The bridge, end to end over real HTTP on 127.0.0.1, with a stand-in `claude` (test/fake-claude.mjs).
// ⚠ The REAL claude CLI is exercised by the manual run in README.md, not here.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import {
  BILLING_ENV_DENY,
  checkSubscriptionLogin,
  childEnv,
  createBridge,
  HOP_MAX_MS,
  TURN_MAX_TOOL_CALLS,
  MAX_HANDOFFS_AT_ONCE,
  MCP_TOOL_TIMEOUT_MS,
  BRIDGE_BUILD,
  loadAllowedOrigins,
  normalizeOrigin,
  parseCli,
  DEFAULT_ALLOWED_ORIGINS,
  newPairingCode,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";

let dir;
let logFile;
let bridge;
let base;

async function start(extra = {}) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-test-"));
  logFile = path.join(dir, "claude.log");
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE,
    allowedOrigins: [APP, "https://app.example.test"],
    workDir: path.join(dir, "work"),
    env: { ...process.env, FAKE_CLAUDE_LOG: logFile, ANTHROPIC_API_KEY: "FAKE-api-key-not-for-the-child", ANTHROPIC_BASE_URL: "http://gateway.invalid", ANTHROPIC_AUTH_TOKEN: "tok", KEEP_ME: "yes", ...extra },
    ...(extra.bridgeOpts ?? {}),
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
}
beforeEach(() => start());
afterEach(async () => {
  await bridge.close();
  await removeTestDir(dir);
});

const runs = () =>
  fs.existsSync(logFile)
    ? fs.readFileSync(logFile, "utf8").trim().split("\n").flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return []; // the stand-in is writing this line right now; the next read has it
        }
      })
    : [];

// "claude was stopped". Off Windows the stand-in logs the SIGTERM it was sent. Windows has no SIGTERM to catch (the bridge ends the
// tree with taskkill /F), so there it is the stand-in's process being gone; only runs that wait forever count, the others end by themselves.
const isWin = process.platform === "win32";
const pidAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const stoppedRuns = () => (isWin ? runs().filter((r) => r.event === "run" && r.prompt.includes("WAITFOREVER") && !pidAlive(r.pid)) : runs().filter((r) => r.event === "sigterm"));

async function pair(origin) {
  const res = await fetch(`${base}/v1/pair`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
    body: JSON.stringify({ code: bridge.pairingCode }),
  });
  return { res, body: await res.json() };
}

/** Plays the app page: one turn, relaying every tool call to `onTool`. */
async function turn(secret, body, onTool = async () => ({ result: "{}", isError: false })) {
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the GilbPlatform agent.", tools: [{ name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } }], ...body }),
  });
  if (res.status !== 200) return { status: res.status, events: [] };
  const events = [];
  let turnId = "";
  const dec = new TextDecoder();
  const reader = res.body.getReader();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const blk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const ev = /event: (.*)/.exec(blk)?.[1];
      const data = /data: (.*)/.exec(blk)?.[1];
      if (!ev) continue;
      const parsed = JSON.parse(data);
      events.push([ev, parsed]);
      if (ev === "start") turnId = parsed.turnId;
      if (ev === "tool_request") {
        const r = await onTool(parsed, turnId);
        await fetch(`${base}/v1/tool-result`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-bridge-secret": secret },
          body: JSON.stringify({ turnId, id: parsed.id, ...r }),
        });
      }
    }
  }
  return { status: 200, events };
}

const HOP_TOOLS = [{ name: "read_record", description: "d", inputSchema: { type: "object", properties: {} } }];
const hop = (secret, parentTurnId, extra = {}, onTool) =>
  turn(secret, { parentTurnId, system: "You are Agent.Outcome.", tools: HOP_TOOLS, prompt: "the task", ...extra }, onTool);

describe("billing: the subscription, never an API key", () => {
  it("childEnv removes every variable that would switch the CLI to an API key, gateway or cloud provider", () => {
    const all = Object.fromEntries(BILLING_ENV_DENY.map((k) => [k, "x"]));
    const out = childEnv({ ...all, PATH: "/bin", HOME: "/h" });
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) expect(out).not.toHaveProperty(k);
    expect(BILLING_ENV_DENY).toEqual(expect.arrayContaining(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]));
    expect(out).toMatchObject({ PATH: "/bin", HOME: "/h" });
  });

  it("the child that runs a turn never sees those variables; other variables pass", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "hello" });
    expect(t.events.map((e) => e[0])).toContain("message");
    const run = runs().find((r) => r.event === "run");
    expect(run).toMatchObject({ hasApiKey: false, hasBaseUrl: false, hasAuthToken: false, keepEnv: "yes" });
  });

  it("childEnv removes whole families by prefix, in any letter case, and keeps proxies and other variables", () => {
    const bad = [
      "ANTHROPIC_FOUNDRY_API_KEY", "ANTHROPIC_BEDROCK_BASE_URL", "ANTHROPIC_VERTEX_PROJECT_ID", "ANTHROPIC_MODEL", "ANTHROPIC_API_KEY_HELPER",
      "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_MANTLE", "CLAUDE_CODE_USE_GATEWAY", "CLAUDE_CODE_USE_SOMETHING_NEW",
      "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN", "CLAUDE_CODE_API_BASE_URL", "CLAUDE_CODE_GATEWAY_TOKEN",
      "CLAUDE_CODE_SESSION_ACCESS_TOKEN", "CLAUDE_API_KEY", "AWS_BEARER_TOKEN_BEDROCK", "AWS_BEARER_TOKEN_OTHER", "anthropic_api_key",
    ];
    const keep = { PATH: "/bin", HOME: "/h", HTTPS_PROXY: "http://p", CLAUDE_CONFIG_DIR: "/c", AWS_PROFILE: "x", XAI_API_KEY: "k" };
    const out = childEnv({ ...Object.fromEntries(bad.map((k) => [k, "x"])), ...keep });
    // MCP_TOOL_TIMEOUT is the one variable the bridge itself adds.
    expect(Object.keys(out).sort()).toEqual([...Object.keys(keep), "MCP_TOOL_TIMEOUT", "CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT"].sort());
  });

  it("the child of a turn and of a hand-off gets none of the prefixed variables", async () => {
    await bridge.close();
    await start({ ANTHROPIC_FOUNDRY_API_KEY: "a", CLAUDE_CODE_OAUTH_TOKEN: "b", CLAUDE_CODE_USE_MANTLE: "1", AWS_BEARER_TOKEN_BEDROCK: "c" });
    const { body } = await pair();
    await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      await hop(body.secret, turnId, { prompt: "hi" });
      return { result: "{}", isError: false };
    });
    const rs = runs().filter((r) => r.event === "run");
    expect(rs.length).toBe(2);
    for (const r of rs) {
      expect(r.envKeys.filter((k) => /^(ANTHROPIC_|CLAUDE_CODE_OAUTH_|CLAUDE_CODE_USE_|AWS_BEARER_TOKEN_)/.test(k))).toEqual([]);
      expect(r.envKeys).toContain("KEEP_ME");
    }
  });

  it("start-up check: a subscription login passes", async () => {
    const r = await checkSubscriptionLogin(FAKE, { ...process.env });
    expect(r).toEqual({ ok: true, info: { email: "p@example.com", subscriptionType: "max" } });
  });

  it("start-up check: an API-key login is refused in plain words", async () => {
    const r = await checkSubscriptionLogin(FAKE, { ...process.env, FAKE_CLAUDE_AUTH: JSON.stringify({ loggedIn: true, authMethod: "api_key" }) });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not with a Claude subscription/);
    expect(r.reason).toMatch(/never on an API key/);
  });

  it("start-up check: not logged in, and no claude installed, are refused in plain words", async () => {
    const out = await checkSubscriptionLogin(FAKE, { ...process.env, FAKE_CLAUDE_AUTH: JSON.stringify({ loggedIn: false }) });
    expect(out).toMatchObject({ ok: false });
    expect(out.reason).toMatch(/not logged in/);
    const missing = await checkSubscriptionLogin("/nonexistent/claude", { ...process.env });
    expect(missing.ok).toBe(false);
    expect(missing.reason).toMatch(/not installed/);
  });

  it("a run whose CLI reports an API-key source is stopped and no answer is shown", async () => {
    await bridge.close();
    await start({ FAKE_API_KEY_SOURCE: "ANTHROPIC_API_KEY" });
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "hello" });
    const names = t.events.map((e) => e[0]);
    expect(names).toContain("error");
    expect(names).not.toContain("message");
    expect(JSON.stringify(t.events)).toMatch(/not your Claude subscription/);
  });
});

describe("billing guard fails closed on the init event", () => {
  const refused = (t) => {
    const names = t.events.map((e) => e[0]);
    expect(names).toContain("error");
    expect(names).not.toContain("message");
    expect(JSON.stringify(t.events)).toMatch(/did not confirm/);
  };
  const unproven = (t) => expect(JSON.stringify(t.events)).toMatch(/did not say how it is signed in/);
  const otherCredential = (t) => {
    expect(JSON.stringify(t.events)).toMatch(/not your Claude subscription/);
    expect(JSON.stringify(t.events)).toMatch(/another credential/);
  };
  it("an init event without apiKeySource is refused", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITNOFIELD" });
    refused(t);
    unproven(t);
  });
  it("no init event at all is refused, even if an answer comes", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITOMIT" });
    refused(t);
    unproven(t);
  });
  it("an init event that arrives after the answer proves nothing", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITLATE" });
    refused(t);
    unproven(t);
  });
  it("a 'no turn ran' result that carries an answer, with no init, is refused", async () => {
    const { body } = await pair();
    refused(await turn(body.secret, { prompt: "ZEROTURNSANSWER" }));
  });
  it("apiKeySource null is refused", async () => {
    await bridge.close();
    await start({ FAKE_INIT: "null" });
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "hello" });
    refused(t);
    unproven(t);
  });
  for (const v of ["user", "project", "ANTHROPIC_API_KEY", "apiKeyHelper", "None", "", " none"]) {
    it(`apiKeySource ${JSON.stringify(v)} is refused`, async () => {
      await bridge.close();
      await start({ FAKE_API_KEY_SOURCE: v });
      const { body } = await pair();
      const t = await turn(body.secret, { prompt: "hello" });
      refused(t);
      if (v === "") unproven(t);
      else otherCredential(t);
    });
  }
  it('apiKeySource "none" proceeds', async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "hello" });
    expect(t.events.map((e) => e[0])).toContain("message");
    expect(t.events.map((e) => e[0])).not.toContain("error");
  });
  it("a later init that also says none keeps the run open and shows the last answer, with one status", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITTWICE" });
    expect(t.events.find((e) => e[0] === "error")).toBeUndefined();
    const messages = t.events.filter((e) => e[0] === "message");
    expect(messages).toHaveLength(1);
    expect(messages[0][1].content).toBe("final answer");
    expect(t.events.filter((e) => e[0] === "status")).toHaveLength(1);
  });
  it("a later init before any result that says none is accepted", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITTWICEBEFORE" });
    expect(t.events.find((e) => e[0] === "error")).toBeUndefined();
    expect(t.events.find((e) => e[0] === "message")[1].content).toBe("final answer");
  });
  it("a later init that reports another credential is refused", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITTWICEKEY" });
    refused(t);
    otherCredential(t);
  });
  it("a later init with no apiKeySource is refused", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITTWICENOFIELD" });
    refused(t);
    unproven(t);
  });
  it("a code turn whose later init is not in the code folder is refused", async () => {
    await bridge.close();
    const home = fs.realpathSync.native(dir);
    const ws = path.join(home, "MyCode");
    fs.mkdirSync(ws);
    bridge = createBridge({
      port: 0,
      claudeBin: FAKE,
      allowedOrigins: [APP, "https://app.example.test"],
      workDir: path.join(home, "work"),
      home,
      workspace: ws,
      codePlatform: "darwin",
      codeEnvExtraPrefixes: ["FAKE_"],
      env: { ...process.env, FAKE_CLAUDE_LOG: logFile, ANTHROPIC_API_KEY: "FAKE-api-key-not-for-the-child", ANTHROPIC_BASE_URL: "http://gateway.invalid", ANTHROPIC_AUTH_TOKEN: "tok", KEEP_ME: "yes" },
    });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    const { body } = await pair();
    const t = await turn(body.secret, { mode: "code", prompt: "INITTWICECWD" });
    expect(t.events.find((e) => e[0] === "message")).toBeUndefined();
    expect(t.events.find((e) => e[0] === "error")[1].message).toBe("The bridge stopped this code turn: Claude Code moved outside the code folder.");
    expect(fs.realpathSync.native(runs().find((r) => r.event === "run").cwd)).toBe(fs.realpathSync.native(ws));
  });
  it("a hand-off whose init event has no apiKeySource, or no init, is refused", async () => {
    const { body } = await pair();
    const hs = [];
    await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      hs.push(await hop(body.secret, turnId, { prompt: "INITNOFIELD" }));
      hs.push(await hop(body.secret, turnId, { prompt: "INITOMIT" }));
      return { result: "{}", isError: false };
    });
    expect(hs.length).toBe(2);
    for (const h of hs) {
      expect(h.events.find((e) => e[0] === "message")).toBeUndefined();
      expect(h.events.find((e) => e[0] === "error")[1].message).toMatch(/did not confirm/);
    }
  });
  it("a hand-off whose later init reports another credential is refused", async () => {
    const { body } = await pair();
    const hs = [];
    await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      hs.push(await hop(body.secret, turnId, { prompt: "INITTWICEKEY" }));
      return { result: "{}", isError: false };
    });
    expect(hs.length).toBe(1);
    expect(hs[0].events.find((e) => e[0] === "message")).toBeUndefined();
    const message = hs[0].events.find((e) => e[0] === "error")[1].message;
    expect(message).toMatch(/not your Claude subscription/);
    expect(message).toMatch(/another credential/);
  });
  it("a later init glued onto the same line as another JSON value is refused and no answer is shown", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITGLUED" });
    refused(t);
    expect(JSON.stringify(t.events)).not.toMatch(/LEAKED/);
    expect(JSON.stringify(t.events)).not.toMatch(/first answer/);
  });
  it("a later init with no trailing newline is refused and no answer is shown", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "INITNONEWLINE" });
    refused(t);
    otherCredential(t);
    expect(JSON.stringify(t.events)).not.toMatch(/ANSWER/);
  });
  it("an unreadable line that is not an init is skipped and the answer is shown", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "NOISELINE" });
    expect(t.events.find((e) => e[0] === "error")).toBeUndefined();
    const messages = t.events.filter((e) => e[0] === "message");
    expect(messages).toHaveLength(1);
    expect(messages[0][1].content).toBe("fine");
  });
  it("a code turn does not forward tool events after a later init reports another credential", async () => {
    await bridge.close();
    const home = fs.realpathSync.native(dir);
    const ws = path.join(home, "MyCode");
    fs.mkdirSync(ws);
    bridge = createBridge({
      port: 0,
      claudeBin: FAKE,
      allowedOrigins: [APP, "https://app.example.test"],
      workDir: path.join(home, "work"),
      home,
      workspace: ws,
      codePlatform: "darwin",
      codeEnvExtraPrefixes: ["FAKE_"],
      env: { ...process.env, FAKE_CLAUDE_LOG: logFile, ANTHROPIC_API_KEY: "FAKE-api-key-not-for-the-child", ANTHROPIC_BASE_URL: "http://gateway.invalid", ANTHROPIC_AUTH_TOKEN: "tok", KEEP_ME: "yes" },
    });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    const { body } = await pair();
    const t = await turn(body.secret, { mode: "code", prompt: "INITTWICEKEYTOOL" });
    refused(t);
    otherCredential(t);
    const names = t.events.map((e) => e[0]);
    const statusAt = names.indexOf("status");
    expect(statusAt).toBeGreaterThanOrEqual(0);
    expect(names.slice(statusAt + 1)).not.toContain("activity");
    expect(names.slice(statusAt + 1)).not.toContain("tool_error");
    expect(t.events.find((e) => e[0] === "activity" && e[1].summary === "leaked tool")).toBeUndefined();
    expect(t.events.find((e) => e[0] === "tool_error")).toBeUndefined();
  });
});

describe("who may talk to the bridge", () => {
  it("answers a Private-Network-Access preflight from an allowed origin", async () => {
    const res = await fetch(`${base}/v1/turn`, {
      method: "OPTIONS",
      headers: { origin: APP, "access-control-request-method": "POST", "access-control-request-headers": "content-type, x-bridge-secret", "access-control-request-private-network": "true" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(res.headers.get("access-control-allow-private-network")).toBe("true");
    expect(res.headers.get("access-control-allow-headers")).toMatch(/x-bridge-secret/);
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("refuses any other origin: 403 and not one CORS header", async () => {
    for (const origin of ["https://evil.example", "http://localhost:5198", "https://app.example.test.evil.example", "null"]) {
      const res = await fetch(`${base}/v1/hello`, { headers: { origin } });
      expect(res.status).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      const pre = await fetch(`${base}/v1/pair`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } });
      expect(pre.status).toBe(403);
      expect(pre.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("refuses a request whose Host is not this computer's loopback (DNS rebinding)", async () => {
    const res = await fetch(`${base}/v1/hello`, { headers: { host: "evil.example" } }).catch(() => null);
    // fetch may refuse to set Host; use a raw request instead.
    const http = await import("node:http");
    const status = await new Promise((resolve) => {
      const r = http.request({ host: "127.0.0.1", port: bridge.port, path: "/v1/hello", headers: { host: "evil.example" } }, (x) => resolve(x.statusCode));
      r.end();
    });
    void res;
    expect(status).toBe(403);
  });

  it("listens on 127.0.0.1 only", () => {
    const addr = bridge.server.address();
    expect(addr.address).toBe("127.0.0.1");
  });

  it("by default no origin is allowed (the host app names its own), and never a wildcard", () => {
    const allowed = loadAllowedOrigins();
    expect(allowed).toEqual([]);
    expect(allowed.some((o) => o.includes("*"))).toBe(false);
  });

  it("an origin that is not on the list gets no CORS header, no pairing and no secret", async () => {
    const res = await fetch(`${base}/v1/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://other-app.example" },
      body: JSON.stringify({ code: bridge.pairingCode }),
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    // and the code was not spent
    const ok = await pair(APP);
    expect(ok.res.status).toBe(200);
  });
});

describe("adding an app's origin", () => {
  const ENV = "GILB_BRIDGE_ALLOW_ORIGINS";
  afterEach(() => {
    delete process.env[ENV];
  });

  it("normalizeOrigin accepts https origins and loopback http, and returns the canonical origin", () => {
    expect(normalizeOrigin("https://app.example.com")).toBe("https://app.example.com");
    expect(normalizeOrigin("https://app.example.com/")).toBe("https://app.example.com");
    expect(normalizeOrigin("https://app.example.com:8443")).toBe("https://app.example.com:8443");
    expect(normalizeOrigin("http://localhost:3000")).toBe("http://localhost:3000");
    expect(normalizeOrigin("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173");
  });

  it("normalizeOrigin refuses wildcards, plain http for a real host, paths, credentials and junk", () => {
    for (const bad of ["*", "https://*.example.com", "http://app.example.com", "https://app.example.com/path", "https://app.example.com?x=1", "https://u:p@app.example.com", "https://app.example.com:443", "app.example.com", "", "null", "file:///x", "javascript:alert(1)", "https://"]) {
      expect(() => normalizeOrigin(bad), bad).toThrow();
    }
  });

  it("--allow-origin may be repeated and parseCli keeps all of them", () => {
    const cli = parseCli(["--allow-origin", "https://a.example", "--port", "47899", "--allow-origin", "https://b.example"]);
    expect(cli.allowOrigins).toEqual(["https://a.example", "https://b.example"]);
    expect(parseCli([]).allowOrigins).toEqual([]);
  });

  it("a missing value, a value that is the next flag, and the --allow-origin=X form are handed on, never skipped", () => {
    expect(parseCli(["--allow-origin"]).allowOrigins).toEqual([""]);
    expect(parseCli(["--allow-origin", "--install"]).allowOrigins).toEqual([""]);
    expect(parseCli(["--allow-origin=https://a.example"]).allowOrigins).toEqual(["https://a.example"]);
    for (const a of [[], ["*"], ["--install"]]) {
      expect(() => loadAllowedOrigins(parseCli(["--allow-origin", ...a.slice(0, 1)]).allowOrigins)).toThrow(/not an origin/);
    }
  });

  it("an added origin is allowed (the default list is empty), and an invalid one is refused loudly, never skipped", () => {
    expect(loadAllowedOrigins(["https://app.example.com"])).toEqual(["https://app.example.com"]);
    expect(() => loadAllowedOrigins(["*"])).toThrow(/not an origin/);
    process.env[ENV] = "https://env.example.com, https://env2.example.com";
    expect(loadAllowedOrigins()).toContain("https://env2.example.com");
    process.env[ENV] = "*";
    expect(() => loadAllowedOrigins()).toThrow();
  });

  it("a bridge started with an added origin answers it, and still refuses a different one", async () => {
    await bridge.close();
    await removeTestDir(dir);
    await start({ bridgeOpts: { allowedOrigins: loadAllowedOrigins(["https://app.example.com"]) } });
    const { res } = await pair("https://app.example.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example.com");
    const other = await fetch(`${base}/v1/hello`, { headers: { origin: "https://app2.example.com" } });
    expect(other.status).toBe(403);
  });
});

describe("the command line refuses a bad origin before anything starts", () => {
  it("--allow-origin '*' exits 2 with a sentence and starts no server", () => {
    let err;
    try {
      execFileSync(process.execPath, [path.join(HERE, "../bridge/bridge.mjs"), "--allow-origin", "*", "--claude", FAKE, "--port", "0"], { encoding: "utf8", stdio: "pipe", timeout: 10000 });
    } catch (e) {
      err = e;
    }
    expect(err?.status).toBe(2);
    expect(String(err?.stderr)).toMatch(/not an origin/);
  });
});

describe("the model the page may name", () => {
  it("a value that could be read as an option is refused (400) and never reaches the child's argv", async () => {
    const { body } = await pair();
    for (const model of ["--dangerously-skip-permissions", "-x"]) {
      const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": body.secret }, body: JSON.stringify({ system: "s", prompt: "hi", model }) });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "That model is not allowed." });
    }
    await turn(body.secret, { prompt: "hi", model: "claude-opus-5-5" });
    const argvs = runs().filter((r) => r.event === "run").map((r) => r.argv);
    expect(argvs).toHaveLength(1);
    expect(argvs[0]).toContain("claude-opus-5-5");
  });
});

describe("unknown options", () => {
  it("a misspelled option exits 2 and names it, instead of starting without what was asked", () => {
    let err;
    try {
      execFileSync(process.execPath, [path.join(HERE, "../bridge/bridge.mjs"), "--allow-orgin", "https://a.example", "--claude", FAKE, "--port", "0"], { encoding: "utf8", stdio: "pipe", timeout: 10000 });
    } catch (e) {
      err = e;
    }
    expect(err?.status).toBe(2);
    expect(String(err?.stderr)).toMatch(/Unknown option: --allow-orgin/);
  });

  it("the explicit default port in an origin gets a plain message", () => {
    expect(() => normalizeOrigin("https://app.example.com:443")).toThrow(/Write it as https:\/\/app\.example\.com\b/);
  });
});

describe("single file", () => {
  it("the built-in default origins are empty", () => {
    expect([...DEFAULT_ALLOWED_ORIGINS]).toEqual([]);
  });

  it("a copy of bridge.mjs alone in an empty folder still loads and uses the default origins", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-single-"));
    const copy = path.join(dir, "bridge.mjs");
    fs.copyFileSync(path.join(HERE, "../bridge/bridge.mjs"), copy);
    const out = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", "const m = await import((await import(\"node:url\")).pathToFileURL(process.env.BRIDGE_COPY).href); console.log(JSON.stringify(m.loadAllowedOrigins()));"],
      // The copy's path goes in an env var, not argv[1]: where tmpdir is not behind a symlink (Linux), argv[1] === the module's
      // own path makes the bridge run its main() on import.
      { cwd: os.tmpdir(), encoding: "utf8", env: { ...process.env, BRIDGE_COPY: copy } },
    );
    expect(JSON.parse(out.trim().split("\n").pop())).toEqual(DEFAULT_ALLOWED_ORIGINS);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("pairing", () => {
  it("a code looks like ABC-DEF without look-alike letters", () => {
    for (let i = 0; i < 50; i++) expect(newPairingCode()).toMatch(/^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
  });

  it("every /v1 route but hello and pair needs the secret", async () => {
    for (const [method, p] of [["POST", "/v1/turn"], ["POST", "/v1/tool-result"], ["POST", "/v1/check"]]) {
      const res = await fetch(`${base}${p}`, { method, headers: { "content-type": "application/json" }, body: "{}" });
      expect(res.status).toBe(401);
      const wrong = await fetch(`${base}${p}`, { method, headers: { "content-type": "application/json", "x-bridge-secret": "nope" }, body: "{}" });
      expect(wrong.status).toBe(401);
    }
  });

  it("the right code gives a secret that works; the code is single use", async () => {
    const code = bridge.pairingCode;
    const { res, body } = await pair(APP);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(body.secret).toMatch(/^[0-9a-f]{64}$/);
    const ok = await fetch(`${base}/v1/check`, { method: "POST", headers: { "x-bridge-secret": body.secret, origin: APP } });
    expect(ok.status).toBe(200);
    expect(bridge.pairingCode).not.toBe(code);
    const again = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    expect(again.status).toBe(401);
  });

  it("the code is accepted in any case, with or without the dash", async () => {
    const compact = bridge.pairingCode.replace("-", "").toLowerCase();
    const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: compact }) });
    expect(res.status).toBe(200);
  });

  it("guessing burns the code: after 5 wrong tries the right one no longer works", async () => {
    const code = bridge.pairingCode;
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: "AAA-AAA" }) });
      expect(res.status).toBe(401);
    }
    expect(bridge.pairingCode).not.toBe(code);
    // the burned code is gone and, since 0.4.2, the door is shut for a while too: the old code gets 429, never a pairing
    const late = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
    expect(late.status).toBe(429);
    expect((await late.json()).retryAfterSec).toBeGreaterThan(0);
  });

  it("unpair makes the secret useless", async () => {
    const { body } = await pair();
    await fetch(`${base}/v1/unpair`, { method: "POST", headers: { "x-bridge-secret": body.secret } });
    const res = await fetch(`${base}/v1/check`, { method: "POST", headers: { "x-bridge-secret": body.secret } });
    expect(res.status).toBe(401);
  });
});

describe("a turn", () => {
  it("runs the person's claude with Claude Code's own tools off, only the GilbPlatform tools allowed, and answers", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "hello there" });
    const msg = t.events.find((e) => e[0] === "message")[1];
    expect(msg).toMatchObject({ role: "assistant", content: "echo: hello there", model: "fake-model", payer: "person-claude-code" });
    expect(msg.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    const status = t.events.find((e) => e[0] === "status")[1];
    expect(status).toMatchObject({ apiKeySource: "none", tools: ["mcp__gilb__list_vaults"] });

    const { argv, cwd } = runs().find((r) => r.event === "run");
    const after = (flag) => argv[argv.indexOf(flag) + 1];
    expect(argv).toContain("-p");
    expect(after("--output-format")).toBe("stream-json");
    expect(after("--tools")).toBe("WebSearch,WebFetch"); // built-in tools: only the two web tools (0.5.8; no shell, no files)
    expect(argv).toContain("--strict-mcp-config");
    expect(after("--allowedTools")).toBe("mcp__gilb");
    expect(after("--permission-mode")).toBe("manual"); // 0.5.8: the bridge's approval tool answers (WebFetch is asked of the person)
    expect(argv).toContain("--restricted");
    expect(after("--system-prompt")).toBe("You are the GilbPlatform agent.");
    expect(after("--system-prompt")).not.toContain("Hands off to"); // E12: the Codex sentence is never added to Claude's prompt
    expect(argv).toContain("--session-id");
    expect(argv).not.toContain("--model"); // Claude Code's own default
    expect(fs.realpathSync(cwd)).toBe(fs.realpathSync(path.join(dir, "work")));
    const mcp = JSON.parse(after("--mcp-config"));
    expect(mcp.mcpServers.gilb.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\//);
    expect(argv.join(" ")).not.toMatch(/dangerously|bypassPermissions/);
  });

  it("passes a model only when the person set one", async () => {
    const { body } = await pair();
    await turn(body.secret, { prompt: "hi", model: "sonnet" });
    const { argv } = runs().find((r) => r.event === "run");
    expect(argv[argv.indexOf("--model") + 1]).toBe("sonnet");
  });

  it("relays a Claude Code tool call to the page over MCP and gives the page's answer back to Claude Code", async () => {
    const { body } = await pair();
    const seen = [];
    const t = await turn(body.secret, { prompt: "CALLTOOL please" }, async (req) => {
      seen.push(req);
      return { result: JSON.stringify({ vaults: ["https://a.example.test/base"] }), isError: false };
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ name: "list_vaults", arguments: '{"q":"x"}' });
    expect(t.events.find((e) => e[0] === "message")[1].content).toBe('tool said: {"vaults":["https://a.example.test/base"]}');
  });

  it("a second turn resumes the Claude Code session; a lost session starts a new one with the thread as text", async () => {
    const { body } = await pair();
    const first = await turn(body.secret, { prompt: "one" });
    const sid = first.events.find((e) => e[0] === "message")[1].sessionId;
    await turn(body.secret, { prompt: "two", sessionId: sid, history: "Person: one\n\nAgent: echo: one" });
    const resumed = runs().filter((r) => r.event === "run")[1];
    expect(resumed.argv[resumed.argv.indexOf("--resume") + 1]).toBe(sid);
    expect(resumed.prompt).toBe("two");

    const lost = await turn(body.secret, { prompt: "three", sessionId: "00000000-0000-4000-8000-000000000000", history: "Person: one" });
    const all = runs().filter((r) => r.event === "run");
    const retry = all[all.length - 1];
    expect(retry.argv).toContain("--session-id");
    expect(retry.prompt).toContain("Earlier in this conversation:\nPerson: one");
    expect(retry.prompt).toContain("three");
    expect(lost.events.map((e) => e[0])).toContain("message");
  });

  it("when the page goes away mid-turn, claude is stopped", async () => {
    const { body } = await pair();
    const ctl = new AbortController();
    const res = await fetch(`${base}/v1/turn`, {
      method: "POST",
      signal: ctl.signal,
      headers: { "content-type": "application/json", "x-bridge-secret": body.secret },
      body: JSON.stringify({ prompt: "WAITFOREVER", system: "s", tools: [] }),
    });
    const reader = res.body.getReader();
    await reader.read(); // start
    for (let i = 0; i < 50 && !runs().some((r) => r.event === "run"); i++) await new Promise((r) => setTimeout(r, 50));
    ctl.abort();
    for (let i = 0; i < 50 && !stoppedRuns().length > 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(stoppedRuns().length > 0).toBe(true);
  });
});

describe("the MCP door Claude Code uses", () => {
  it("is not reachable from a browser, and needs the turn's own token", async () => {
    const { body } = await pair();
    // Start a turn that stays open so a turn id + token exist.
    const res = await fetch(`${base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": body.secret },
      body: JSON.stringify({ prompt: "WAITFOREVER", system: "s", tools: [] }),
    });
    for (let i = 0; i < 50 && !runs().some((r) => r.event === "run"); i++) await new Promise((r) => setTimeout(r, 50));
    const url = JSON.parse(runs().find((r) => r.event === "run").argv.reduce((a, v, i, arr) => (arr[i - 1] === "--mcp-config" ? v : a), "")).mcpServers.gilb.url;
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };
    const asBrowser = await fetch(url, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify(init) });
    expect(asBrowser.status).toBe(403);
    const badToken = await fetch(url.replace(/[0-9a-f]{48}$/, "0".repeat(48)), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(init) });
    expect(badToken.status).toBe(404);
    const good = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(init) });
    expect(good.status).toBe(200);
    expect((await good.json()).result.serverInfo.name).toBe("gilb");
    await res.body.cancel();
  });
});

describe("a hand-off to another agent is a nested turn on the same bridge", () => {

  it("runs the hand-off as its own claude, with its own prompt and tool set, tools off, no session, no key; its answer goes back to the asking turn", async () => {
    const { body } = await pair();
    let nested;
    const t = await turn(body.secret, { prompt: "CALLTOOL please" }, async (req, turnId) => {
      nested = await hop(body.secret, turnId);
      const message = nested.events.find((e) => e[0] === "message");
      return { result: JSON.stringify({ role: "Agent.Outcome", content: message[1].content }), isError: false };
    });
    expect(nested.status).toBe(200);
    expect(nested.events.find((e) => e[0] === "message")[1]).toMatchObject({ content: "echo: the task", payer: "person-claude-code" });
    expect(t.events.find((e) => e[0] === "message")[1].content).toContain("Agent.Outcome");
    const rs = runs().filter((r) => r.event === "run");
    expect(rs).toHaveLength(2);
    const [parentRun, childRun] = rs;
    const a = (run, n) => run.argv[run.argv.indexOf(n) + 1];
    expect(a(childRun, "--system-prompt")).toBe("You are Agent.Outcome.");
    expect(a(parentRun, "--system-prompt")).toBe("You are the GilbPlatform agent.");
    expect(a(childRun, "--tools")).toBe("");
    expect(childRun.argv).toContain("--strict-mcp-config");
    expect(childRun.argv).toContain("--restricted");
    expect(childRun.argv).not.toContain("--resume");
    expect(a(childRun, "--mcp-config")).not.toBe(a(parentRun, "--mcp-config"));
    expect(childRun).toMatchObject({ hasApiKey: false, hasBaseUrl: false, hasAuthToken: false, keepEnv: "yes" });
  });

  it("a hand-off cannot hand off again, and the bridge says so", async () => {
    const { body } = await pair();
    let grand;
    await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      await hop(body.secret, turnId, { prompt: "CALLTOOL inner" }, async (req2, hopId) => {
        grand = await hop(body.secret, hopId);
        return { result: "{}", isError: false };
      });
      return { result: "{}", isError: false };
    });
    expect(grand.status).toBe(400);
    expect(runs().filter((r) => r.event === "run")).toHaveLength(2);
  });

  it("a second hand-off of the same turn runs while the first is still in a tool call", async () => {
    const { body } = await pair();
    let second;
    await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      await hop(body.secret, turnId, { prompt: "CALLTOOL first" }, async () => {
        second = await hop(body.secret, turnId);
        return { result: "{}", isError: false };
      });
      return { result: "{}", isError: false };
    });
    expect(second.status).toBe(200);
    expect(second.events.find((e) => e[0] === "message")[1].content).toBe("echo: the task");
  });

  it("a hand-off for a turn that is not running is refused", async () => {
    const { body } = await pair();
    const r = await hop(body.secret, "deadbeefdeadbeef");
    expect(r.status).toBe(404);
  });

  it("the turn and its hand-offs share one budget of tool calls; past it the model is told and nothing is relayed", async () => {
    await bridge.close();
    await start({ bridgeOpts: { maxToolCalls: 2 } });
    const { body } = await pair();
    const relayed = [];
    let texts = [];
    await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      relayed.push("parent");
      for (const label of ["first", "second"]) {
        const h = await hop(body.secret, turnId, { prompt: `CALLTOOL ${label}` }, async () => {
          relayed.push(label);
          return { result: "{}", isError: false };
        });
        texts.push(h.events.find((e) => e[0] === "message")?.[1].content ?? "");
      }
      return { result: "{}", isError: false };
    });
    expect(relayed).toEqual(["parent", "first"]);
    expect(texts[1]).toMatch(/used all its tool rounds/);
  });

  it("a hand-off that runs too long is stopped by the bridge, and the asking turn goes on", async () => {
    await bridge.close();
    await start({ bridgeOpts: { hopMaxMs: 300 } });
    const { body } = await pair();
    let h;
    const t = await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      h = await hop(body.secret, turnId, { prompt: "WAITFOREVER" });
      return { result: "{}", isError: false };
    });
    expect(h.events.find((e) => e[0] === "error")[1].message).toMatch(/took too long/);
    expect(t.events.find((e) => e[0] === "message")).toBeTruthy();
    // The bridge answers when it has sent the stop; the stand-in logs "sigterm" (off Windows) or is seen dead (Windows) a moment later, so wait for it.
    for (let i = 0; i < 100 && !(stoppedRuns().length > 0); i++) await new Promise((r) => setTimeout(r, 50));
    expect(stoppedRuns().length > 0).toBe(true);
  });

  it("a hand-off whose CLI reports an API-key source is stopped, as a turn is", async () => {
    const { body } = await pair();
    let h;
    await turn(body.secret, { prompt: "CALLTOOL" }, async (req, turnId) => {
      h = await hop(body.secret, turnId, { prompt: "APIKEYSOURCE" });
      return { result: "{}", isError: false };
    });
    expect(h.events.find((e) => e[0] === "message")).toBeUndefined();
    expect(h.events.find((e) => e[0] === "error")[1].message).toMatch(/API key/);
  });
});

describe("the page is told when the tool-call budget is spent", () => {
  it("B1 the default budget is 600 tool calls for one message and its hand-offs", () => {
    expect(TURN_MAX_TOOL_CALLS).toBe(600);
  });

  it("B2 by default the 241st tool call is relayed, not refused", async () => {
    const { body } = await pair();
    let relayed = 0;
    let spent = 0;
    const t = await turn(body.secret, { prompt: "CALLTOOL" }, async (_req, turnId) => {
      relayed++;
      for (let i = 0; i < 240; i++) {
        const h = await hop(body.secret, turnId, { prompt: `CALLTOOL ${i}` }, async () => {
          relayed++;
          return { result: "{}", isError: false };
        });
        spent += h.events.filter((e) => e[0] === "budget_spent").length;
      }
      return { result: "{}", isError: false };
    });
    expect(relayed).toBe(241);
    expect(spent).toBe(0);
    expect(t.events.filter((e) => e[0] === "budget_spent")).toHaveLength(0);
  }, 300000); // 241 sequential claude starts: about 100 s on a Windows runner, so the old 120 s was too tight

  it("a turn whose tool calls exceed a small budget gets one budget_spent event, and its final message carries budgetSpent", async () => {
    await bridge.close();
    await start({ bridgeOpts: { maxToolCalls: 0 } });
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "CALLTOOL" });
    const spent = t.events.filter((e) => e[0] === "budget_spent");
    expect(spent).toHaveLength(1);
    expect(spent[0][1]).toEqual({ type: "budget_spent", maxToolCalls: 0 });
    expect(t.events.find((e) => e[0] === "message")[1]).toMatchObject({ budgetSpent: true, payer: "person-claude-code" });
  });

  it("a nested hand-off that spends the budget tells the root turn once, and only the root message is marked", async () => {
    await bridge.close();
    await start({ bridgeOpts: { maxToolCalls: 1 } });
    const { body } = await pair();
    const nested = [];
    const t = await turn(body.secret, { prompt: "CALLTOOL" }, async (_req, turnId) => {
      for (const label of ["first", "second"]) nested.push(await hop(body.secret, turnId, { prompt: `CALLTOOL ${label}` }));
      return { result: "{}", isError: false };
    });
    const spent = t.events.filter((e) => e[0] === "budget_spent");
    expect(spent).toHaveLength(1);
    expect(spent[0][1]).toEqual({ type: "budget_spent", maxToolCalls: 1 });
    expect(t.events.find((e) => e[0] === "message")[1].budgetSpent).toBe(true);
    expect(nested).toHaveLength(2);
    for (const h of nested) {
      expect(h.events.filter((e) => e[0] === "budget_spent")).toHaveLength(0);
      expect(h.events.find((e) => e[0] === "message")[1]).not.toHaveProperty("budgetSpent");
    }
  });

  it("a normal turn's final message has no budgetSpent key", async () => {
    const { body } = await pair();
    const t = await turn(body.secret, { prompt: "hello" });
    expect(t.events.find((e) => e[0] === "message")[1]).not.toHaveProperty("budgetSpent");
    expect(t.events.some((e) => e[0] === "budget_spent")).toBe(false);
  });
});

describe("the Claude CLI waits as long as the bridge allows (MCP_TOOL_TIMEOUT)", () => {
  it("the constant is the hand-off limit plus a minute, in milliseconds", () => {
    expect(MCP_TOOL_TIMEOUT_MS).toBe(HOP_MAX_MS + 60000);
  });

  it("childEnv sets it when the person has none", () => {
    expect(childEnv({ PATH: "/bin" }).MCP_TOOL_TIMEOUT).toBe(String(HOP_MAX_MS + 60000));
  });

  it("childEnv keeps a larger value of the person's own, and raises a smaller one", () => {
    expect(childEnv({ MCP_TOOL_TIMEOUT: String(HOP_MAX_MS * 10) }).MCP_TOOL_TIMEOUT).toBe(String(HOP_MAX_MS * 10));
    expect(childEnv({ MCP_TOOL_TIMEOUT: "30000" }).MCP_TOOL_TIMEOUT).toBe(String(HOP_MAX_MS + 60000));
    expect(childEnv({ MCP_TOOL_TIMEOUT: "not a number" }).MCP_TOOL_TIMEOUT).toBe(String(HOP_MAX_MS + 60000));
  });

  it("the spawned claude gets it", async () => {
    const { body } = await pair();
    await turn(body.secret, { prompt: "hello" });
    expect(runs().find((r) => r.event === "run").mcpToolTimeout).toBe(String(HOP_MAX_MS + 60000));
  });

  it("a larger value in the person's environment reaches the spawned claude; a smaller one is raised", async () => {
    await bridge.close();
    await start({ MCP_TOOL_TIMEOUT: String(HOP_MAX_MS * 10) });
    let { body } = await pair();
    await turn(body.secret, { prompt: "hello" });
    expect(runs().find((r) => r.event === "run").mcpToolTimeout).toBe(String(HOP_MAX_MS * 10));
    await bridge.close();
    await start({ MCP_TOOL_TIMEOUT: "1000" });
    ({ body } = await pair());
    await turn(body.secret, { prompt: "hello" });
    expect(runs().find((r) => r.event === "run").mcpToolTimeout).toBe(String(HOP_MAX_MS + 60000));
  });
});

describe("an abandoned hand-off is stopped", () => {
  const PARENT_TOOLS = [
    { name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } },
    { name: "run_named_role", description: "d", inputSchema: { type: "object", properties: {} } },
  ];
  const until = async (fn, what) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  /** Opens a parent turn that stays alive, collecting its stream events; returns its turn id and the MCP address of its claude. */
  async function openParent(secret) {
    const events = [];
    const res = await fetch(`${base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": secret },
      body: JSON.stringify({ system: "s", tools: PARENT_TOOLS, prompt: "WAITFOREVER" }),
    });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    void (async () => {
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true }));
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const blk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /event: (.*)/.exec(blk)?.[1];
          const data = /data: (.*)/.exec(blk)?.[1];
          if (ev && data) events.push([ev, JSON.parse(data)]);
        }
      }
    })();
    await until(() => events.some((e) => e[0] === "start") && runs().some((r) => r.event === "run"), "the parent turn to start");
    const turnId = events.find((e) => e[0] === "start")[1].turnId;
    const cfg = JSON.parse(runs().find((r) => r.event === "run").argv[runs().find((r) => r.event === "run").argv.indexOf("--mcp-config") + 1]);
    return { events, turnId, mcpUrl: cfg.mcpServers.gilb.url, close: () => reader.cancel().catch(() => undefined) };
  }
  const rpc = (url, msg) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", ...msg }) });

  it("notifications/cancelled for a pending run_named_role call stops the nested claude, frees the turn for the next hand-off, and tells the page", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    const call = rpc(parent.mcpUrl, { id: 77, method: "tools/call", params: { name: "run_named_role", arguments: { role: "R", task: "t" } } });
    await until(() => parent.events.some((e) => e[0] === "tool_request"), "the tool request");
    const reqId = parent.events.find((e) => e[0] === "tool_request")[1].id;

    // The hand-off the page opened for it.
    const nested = hop(body.secret, parent.turnId, { prompt: "WAITFOREVER" });
    await until(() => runs().filter((r) => r.event === "run").length === 2, "the nested claude");

    // The parent's claude abandons the call.
    expect((await rpc(parent.mcpUrl, { method: "notifications/cancelled", params: { requestId: 77, reason: "timed out" } })).status).toBe(202);

    await until(() => stoppedRuns().length > 0, "the nested claude to get SIGTERM");
    await until(() => parent.events.some((e) => e[0] === "tool_cancelled"), "tool_cancelled on the parent stream");
    expect(parent.events.find((e) => e[0] === "tool_cancelled")[1]).toEqual({ type: "tool_cancelled", id: reqId });
    await nested; // its stream ends
    // The turn is free: the next hand-off is accepted, not 429.
    const next = await hop(body.secret, parent.turnId, { prompt: "again" });
    expect(next.status).toBe(200);
    expect(next.events.find((e) => e[0] === "message")[1].content).toBe("echo: again");
    // The abandoned call itself was settled, so nothing waits on it.
    const settled = await call;
    expect(settled.status).toBe(200);
    await parent.close();
  });

  it("a cancel for a call that is not a hand-off leaves a running hand-off alone", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    void rpc(parent.mcpUrl, { id: 5, method: "tools/call", params: { name: "list_vaults", arguments: {} } });
    await until(() => parent.events.some((e) => e[0] === "tool_request"), "the tool request");
    const nested = hop(body.secret, parent.turnId, { prompt: "WAITFOREVER" });
    await until(() => runs().filter((r) => r.event === "run").length === 2, "the nested claude");
    await rpc(parent.mcpUrl, { method: "notifications/cancelled", params: { requestId: 5 } });
    await until(() => parent.events.some((e) => e[0] === "tool_cancelled"), "tool_cancelled");
    await new Promise((r) => setTimeout(r, 250));
    expect(stoppedRuns().length > 0).toBe(false);
    await parent.close();
    void nested;
  });

  it("the parent's claude exiting while a hand-off call is pending stops the nested claude", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    void rpc(parent.mcpUrl, { id: 9, method: "tools/call", params: { name: "run_named_role", arguments: {} } });
    await until(() => parent.events.some((e) => e[0] === "tool_request"), "the tool request");
    const nested = hop(body.secret, parent.turnId, { prompt: "WAITFOREVER" });
    await until(() => runs().filter((r) => r.event === "run").length === 2, "the nested claude");
    // Kill the PARENT claude only (the first run).
    process.kill(runs().find((r) => r.event === "run").pid, "SIGKILL");
    await until(() => (isWin ? (() => { const n = runs().filter((r) => r.event === "run")[1]; return Boolean(n) && !pidAlive(n.pid); })() : stoppedRuns().length >= 1), "the nested claude to get SIGTERM");
    const r = await nested;
    expect(r.status).toBe(200);
  });

  const postResult = (secret, turnId, id, extra = {}) =>
    fetch(`${base}/v1/tool-result`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": secret },
      body: JSON.stringify({ turnId, id, result: "{}", isError: false, ...extra }),
    });

  it("a result posted late for a cancelled call is ignored with 200, and the turn goes on", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    const call = rpc(parent.mcpUrl, { id: 77, method: "tools/call", params: { name: "run_named_role", arguments: {} } });
    await until(() => parent.events.some((e) => e[0] === "tool_request"), "the tool request");
    const reqId = parent.events.find((e) => e[0] === "tool_request")[1].id;
    await rpc(parent.mcpUrl, { method: "notifications/cancelled", params: { requestId: 77 } });
    await until(() => parent.events.some((e) => e[0] === "tool_cancelled"), "tool_cancelled");
    await call;
    const late = await postResult(body.secret, parent.turnId, reqId);
    expect(late.status).toBe(200);
    expect(await late.json()).toEqual({ ignored: true, reason: "cancelled" });
    expect(parent.events.some((e) => e[0] === "error")).toBe(false);
    // The turn still works: a next call is relayed and answered.
    const next = rpc(parent.mcpUrl, { id: 78, method: "tools/call", params: { name: "list_vaults", arguments: {} } });
    await until(() => parent.events.filter((e) => e[0] === "tool_request").length === 2, "the next tool request");
    const nextId = parent.events.filter((e) => e[0] === "tool_request")[1][1].id;
    const ok = await postResult(body.secret, parent.turnId, nextId, { result: "fine" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect((await (await next).json()).result.content[0].text).toBe("fine");
    await parent.close();
  });

  it("a result for an id that never existed is still 404", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    const r = await postResult(body.secret, parent.turnId, "deadbeefdeadbeef");
    expect(r.status).toBe(404);
    await parent.close();
  });
});

describe("a pending tool call is kept alive with progress notifications (HT2)", () => {
  const TOOLS = [{ name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } }];
  const until = async (fn, what) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  async function openParent(secret) {
    const events = [];
    const res = await fetch(`${base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": secret },
      body: JSON.stringify({ system: "s", tools: TOOLS, prompt: "WAITFOREVER" }),
    });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    void (async () => {
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true }));
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const blk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /event: (.*)/.exec(blk)?.[1];
          const data = /data: (.*)/.exec(blk)?.[1];
          if (ev && data) events.push([ev, JSON.parse(data)]);
        }
      }
    })();
    await until(() => events.some((e) => e[0] === "start") && runs().some((r) => r.event === "run"), "the parent turn to start");
    const turnId = events.find((e) => e[0] === "start")[1].turnId;
    const run = runs().find((r) => r.event === "run");
    const cfg = JSON.parse(run.argv[run.argv.indexOf("--mcp-config") + 1]);
    return { events, turnId, mcpUrl: cfg.mcpServers.gilb.url, secret, close: () => reader.cancel().catch(() => undefined) };
  }
  const call = (url, msg, accept = "application/json, text/event-stream", meta = { progressToken: "tok-1" }) =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept },
      body: JSON.stringify({ jsonrpc: "2.0", ...msg, params: { ...msg.params, ...(meta ? { _meta: meta } : {}) } }),
    });
  const LIST = { id: 1, method: "tools/call", params: { name: "list_vaults", arguments: {} } };
  const answer = (p, text = "fine") => {
    const id = p.events.filter((e) => e[0] === "tool_request").at(-1)[1].id;
    return fetch(`${base}/v1/tool-result`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": p.secret },
      body: JSON.stringify({ turnId: p.turnId, id, result: text, isError: false }),
    });
  };
  const sseEvents = (text) =>
    text.split("\n\n").filter(Boolean).map((blk) => {
      expect(blk).toMatch(/^(event: message\n)?data: /);
      return JSON.parse(/data: (.*)/.exec(blk)[1]);
    });

  beforeEach(async () => {
    await bridge.close();
    await start({ bridgeOpts: { progressEveryMs: 40 } });
  });

  it("sends increasing progress notifications with the caller's token, then the result, as valid SSE", async () => {
    const { body } = await pair();
    const p = await openParent(body.secret);
    const r = call(p.mcpUrl, LIST);
    await until(() => p.events.some((e) => e[0] === "tool_request"), "the tool request");
    await new Promise((res) => setTimeout(res, 250));
    await answer(p);
    const resp = await r;
    expect(resp.status).toBe(200);
    expect(resp.headers.get("content-type")).toMatch(/text\/event-stream/);
    const msgs = sseEvents(await resp.text());
    const prog = msgs.filter((m) => m.method === "notifications/progress");
    expect(prog.length).toBeGreaterThanOrEqual(2);
    expect(prog.every((m) => m.params.progressToken === "tok-1")).toBe(true);
    const nums = prog.map((m) => m.params.progress);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(new Set(nums).size).toBe(nums.length);
    expect(nums[0]).toBe(1);
    const last = msgs.at(-1);
    expect(last.id).toBe(1);
    expect(last.result.content[0].text).toBe("fine");
    await p.close();
  });

  it("without a progressToken the answer is plain JSON with no progress", async () => {
    const { body } = await pair();
    const p = await openParent(body.secret);
    const r = call(p.mcpUrl, LIST, "application/json, text/event-stream", null);
    await until(() => p.events.some((e) => e[0] === "tool_request"), "the tool request");
    await new Promise((res) => setTimeout(res, 150));
    await answer(p);
    const resp = await r;
    expect(resp.headers.get("content-type")).toMatch(/application\/json/);
    expect((await resp.json()).result.content[0].text).toBe("fine");
    await p.close();
  });

  it("without text/event-stream in Accept the answer is plain JSON with no progress", async () => {
    const { body } = await pair();
    const p = await openParent(body.secret);
    const r = call(p.mcpUrl, LIST, "application/json");
    await until(() => p.events.some((e) => e[0] === "tool_request"), "the tool request");
    await new Promise((res) => setTimeout(res, 150));
    await answer(p);
    const resp = await r;
    expect(resp.headers.get("content-type")).toMatch(/application\/json/);
    expect((await resp.json()).result.content[0].text).toBe("fine");
    await p.close();
  });

  it("a call that settles before the interval sends no progress", async () => {
    await bridge.close();
    await start({ bridgeOpts: { progressEveryMs: 5000 } });
    const { body } = await pair();
    const p = await openParent(body.secret);
    const r = call(p.mcpUrl, LIST);
    await until(() => p.events.some((e) => e[0] === "tool_request"), "the tool request");
    await answer(p);
    const msgs = sseEvents(await (await r).text());
    expect(msgs.some((m) => m.method === "notifications/progress")).toBe(false);
    expect(msgs.at(-1).result.content[0].text).toBe("fine");
    await p.close();
  });

  it("notifications/cancelled stops the progress timer", async () => {
    const { body } = await pair();
    const p = await openParent(body.secret);
    const r = call(p.mcpUrl, LIST);
    await until(() => p.events.some((e) => e[0] === "tool_request"), "the tool request");
    await new Promise((res) => setTimeout(res, 150));
    await fetch(p.mcpUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }) });
    const resp = await r;
    const msgs = sseEvents(await resp.text());
    // Nothing follows the settled result: the stream ended with it.
    expect(msgs.at(-1).id).toBe(1);
    expect(msgs.slice(0, -1).every((m) => m.method === "notifications/progress")).toBe(true);
    await p.close();
  });
});

describe("several hand-offs of one turn, and a call that ends stops only its own", () => {
  const PARENT_TOOLS = [
    { name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } },
    { name: "run_named_role", description: "d", inputSchema: { type: "object", properties: {} } },
    { name: "ask_agent_concept", description: "d", inputSchema: { type: "object", properties: {} } },
  ];
  const until = async (fn, what) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  /** Opens a turn and reads its stream in the background. A non-200 is returned with its JSON body and no events. */
  async function openTurn(secret, body) {
    const events = [];
    const res = await fetch(`${base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": secret },
      body: JSON.stringify(body),
    });
    if (res.status !== 200) return { status: res.status, events, body: await res.json().catch(() => null), close: async () => {} };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const pump = (async () => {
      for (;;) {
        const { done, value } = await reader.read().catch(() => ({ done: true }));
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const blk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /event: (.*)/.exec(blk)?.[1];
          const data = /data: (.*)/.exec(blk)?.[1];
          if (ev && data) events.push([ev, JSON.parse(data)]);
        }
      }
    })();
    return {
      status: 200,
      events,
      close: async () => {
        await reader.cancel().catch(() => undefined);
        await pump.catch(() => undefined);
      },
    };
  }
  const rpc = (url, msg) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", ...msg }) });
  const hopBody = (parentTurnId, extra = {}) => ({
    system: "You are Agent.Outcome.",
    tools: HOP_TOOLS,
    prompt: "WAITFOREVER",
    parentTurnId,
    ...extra,
  });
  async function openParent(secret) {
    const parent = await openTurn(secret, { system: "s", tools: PARENT_TOOLS, prompt: "WAITFOREVER" });
    await until(() => parent.events.some((e) => e[0] === "start") && runs().some((r) => r.event === "run"), "the parent turn to start");
    const turnId = parent.events.find((e) => e[0] === "start")[1].turnId;
    const run = runs().find((r) => r.event === "run");
    const cfg = JSON.parse(run.argv[run.argv.indexOf("--mcp-config") + 1]);
    return { ...parent, turnId, mcpUrl: cfg.mcpServers.gilb.url };
  }

  it("two hand-offs of one turn run at the same time, and the fifth is told to wait", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    const hops = [];
    for (let i = 0; i < MAX_HANDOFFS_AT_ONCE; i++) {
      const h = await openTurn(body.secret, hopBody(parent.turnId));
      expect(h.status).toBe(200);
      await until(() => h.events.some((e) => e[0] === "start"), `hand-off ${i + 1} to start`);
      hops.push(h);
    }
    const ids = hops.map((h) => h.events.find((e) => e[0] === "start")[1].turnId);
    expect(new Set(ids).size).toBe(MAX_HANDOFFS_AT_ONCE);
    expect(ids[0]).toMatch(/^[0-9a-f]{16}$/);
    await until(() => runs().filter((r) => r.event === "run").length === 1 + MAX_HANDOFFS_AT_ONCE, "every hand-off claude");
    const fifth = await openTurn(body.secret, hopBody(parent.turnId, { prompt: "the task" }));
    expect(fifth.status).toBe(429);
    expect(fifth.body).toEqual({
      error: `Too many hand-offs are running for this turn at once (${MAX_HANDOFFS_AT_ONCE}). Wait for one to answer.`,
    });
    expect(runs().filter((r) => r.event === "run")).toHaveLength(1 + MAX_HANDOFFS_AT_ONCE);
    await parent.close();
    for (const h of hops) await h.close();
  });

  it("cancelling one hand-off call stops that nested turn and leaves the other running", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    void rpc(parent.mcpUrl, { id: 77, method: "tools/call", params: { name: "run_named_role", arguments: { role: "R", task: "t" } } });
    void rpc(parent.mcpUrl, { id: 78, method: "tools/call", params: { name: "ask_agent_concept", arguments: {} } });
    await until(() => parent.events.filter((e) => e[0] === "tool_request").length === 2, "both tool requests");
    const reqs = parent.events.filter((e) => e[0] === "tool_request").map((e) => e[1]);
    // The two calls are in flight together, so the page sees them in whichever order the bridge read them.
    const reqA = reqs.find((r) => r.name === "run_named_role").id;
    const reqB = reqs.find((r) => r.name === "ask_agent_concept").id;
    const hopA = await openTurn(body.secret, hopBody(parent.turnId, { parentCallId: reqA }));
    const hopB = await openTurn(body.secret, hopBody(parent.turnId, { parentCallId: reqB }));
    await until(() => hopA.events.some((e) => e[0] === "start") && hopB.events.some((e) => e[0] === "start"), "both hand-offs to start");
    await until(() => runs().filter((r) => r.event === "run").length === 3, "both nested claudes");

    expect((await rpc(parent.mcpUrl, { method: "notifications/cancelled", params: { requestId: 77, reason: "gave up" } })).status).toBe(202);
    await until(() => parent.events.some((e) => e[0] === "tool_cancelled"), "tool_cancelled");
    expect(parent.events.filter((e) => e[0] === "tool_cancelled").map((e) => e[1])).toEqual([{ type: "tool_cancelled", id: reqA }]);
    await until(() => hopA.events.some((e) => e[0] === "error"), "the cancelled hand-off to stop");
    await new Promise((r) => setTimeout(r, 200));
    expect(stoppedRuns()).toHaveLength(1);
    expect(hopB.events.some((e) => e[0] === "error")).toBe(false);
    expect(hopB.events.some((e) => e[0] === "start")).toBe(true);
    await parent.close();
    await hopA.close();
    await hopB.close();
  });

  it("the CLI closing an SSE tool call before the answer cancels it, stops its hand-off, and the next hand-off starts", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    const ac = new AbortController();
    const sse = fetch(parent.mcpUrl, {
      method: "POST",
      signal: ac.signal,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 77,
        method: "tools/call",
        params: { name: "run_named_role", arguments: { role: "R" }, _meta: { progressToken: "tok-abort" } },
      }),
    }).catch((e) => e);
    await until(() => parent.events.some((e) => e[0] === "tool_request"), "the tool request");
    const reqId = parent.events.find((e) => e[0] === "tool_request")[1].id;
    const nested = await openTurn(body.secret, hopBody(parent.turnId, { parentCallId: reqId }));
    await until(() => nested.events.some((e) => e[0] === "start") && runs().filter((r) => r.event === "run").length === 2, "the nested claude");
    ac.abort();
    await sse;
    await until(() => parent.events.some((e) => e[0] === "tool_cancelled"), "tool_cancelled");
    expect(parent.events.find((e) => e[0] === "tool_cancelled")[1]).toEqual({ type: "tool_cancelled", id: reqId });
    await until(() => stoppedRuns().length > 0, "the nested claude to get SIGTERM");
    const next = await hop(body.secret, parent.turnId, { prompt: "again" });
    expect(next.status).toBe(200);
    expect(next.events.find((e) => e[0] === "start")).toBeTruthy();
    expect(next.events.find((e) => e[0] === "message")[1].content).toBe("echo: again");
    await nested.close();
    await parent.close();
  });

  it("a parentCallId that is not a waiting hand-off call is refused and starts nothing", async () => {
    const { body } = await pair();
    const parent = await openParent(body.secret);
    const runsNow = () => runs().filter((r) => r.event === "run").length;
    const before = runsNow();
    const missing = await openTurn(body.secret, hopBody(parent.turnId, { parentCallId: "0123456789abcdef", prompt: "the task" }));
    expect(missing.status).toBe(409);
    expect(missing.body).toEqual({ error: "The call that asked for this hand-off is no longer waiting." });
    expect(runsNow()).toBe(before);

    void rpc(parent.mcpUrl, { id: 5, method: "tools/call", params: { name: "list_vaults", arguments: {} } });
    await until(() => parent.events.some((e) => e[0] === "tool_request"), "the tool request");
    const vaultId = parent.events.find((e) => e[0] === "tool_request")[1].id;
    const notHandoff = await openTurn(body.secret, hopBody(parent.turnId, { parentCallId: vaultId, prompt: "the task" }));
    expect(notHandoff.status).toBe(409);
    expect(notHandoff.body).toEqual({ error: "The call that asked for this hand-off is no longer waiting." });
    const bad = await openTurn(body.secret, hopBody(parent.turnId, { parentCallId: "NOT-AN-ID", prompt: "the task" }));
    expect(bad.status).toBe(409);
    expect(runsNow()).toBe(before);
    await parent.close();
  });
});

describe("hello reports the build", () => {
  it("GET /v1/hello returns build equal to the package version", async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(HERE, "../package.json"), "utf8"));
    const res = await fetch(`${base}/v1/hello`);
    expect(res.status).toBe(200);
    const body = await res.json();
    delete body.openFolder; // 0.3.18: true or absent depending on this computer; covered in openFolder.test.mjs
    expect(body).toEqual({ bridge: "gilb-claude-code-bridge", version: "1", build: "0.10.10", billing: "claude-subscription", relay: true, codeTurns: true, workspace: false, codeMode: null, access: null, options: { models: ["opus", "sonnet", "haiku", "fable"], efforts: ["low", "medium", "high", "xhigh", "max"], delegateCoding: true, helpers: { coding: ["opus", "sonnet", "haiku", "fable"], writing: ["opus", "sonnet", "haiku", "fable"], reading: ["opus", "sonnet", "haiku", "fable"] }, images: { maxCount: 4, maxBytes: 5242880, types: ["image/png", "image/jpeg", "image/gif", "image/webp"] }, git: { save: true, push: true } } });
    expect(body.build).toBe(pkg.version);
    expect(body.build).toBe(BRIDGE_BUILD);
  });
});

describe("the Claude CLI idle limit (CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT)", () => {
  it("childEnv sets it to the same value as MCP_TOOL_TIMEOUT, keeps a larger own value, raises a smaller one", () => {
    const want = String(HOP_MAX_MS + 60000);
    expect(childEnv({ PATH: "/bin" }).CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT).toBe(want);
    expect(childEnv({ CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: String(HOP_MAX_MS * 10) }).CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT).toBe(String(HOP_MAX_MS * 10));
    expect(childEnv({ CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: "1000" }).CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT).toBe(want);
  });
});

describe("relay window (for Safari)", () => {
  const OWN = () => base; // http://127.0.0.1:<port>
  const relayed = (p, origin, relayOrigin, extra = {}) =>
    fetch(`${base}${p}`, {
      method: extra.method ?? "GET",
      headers: { ...(origin ? { origin } : {}), ...(relayOrigin ? { "x-gilb-relay-origin": relayOrigin } : {}), ...(extra.headers ?? {}) },
      body: extra.body,
    });

  it("GET /relay serves the page with the pinned headers and no CORS", async () => {
    const res = await fetch(`${base}/relay`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const csp = res.headers.get("content-security-policy");
    expect(csp).toBe("default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const html = await res.text();
    expect(html).toContain("Claude Code bridge window");
    expect(html).toContain("keep this open while you chat. You can minimise it.");
    const script = await (await fetch(`${base}/relay.js`)).text();
    expect(script).toContain("The page that opened this window has closed. You can close it.");
    expect(script).toContain("Connected to ");
    // 0.5.0: no inline script and no inline style; the script is its own same-origin file with the same headers
    expect(html).toContain('<script src="/relay.js"></script>');
    expect(html).not.toMatch(/<script>|style=|<style/);
    const js = await fetch(`${base}/relay.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(js.headers.get("content-security-policy")).toBe(csp);
    expect(js.headers.get("x-frame-options")).toBe("DENY");
    expect(js.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("the relay script sends the head before any answer, then the body (res) or chunks + end (stream); abort replies err 'aborted'", async () => {
    const html = await (await fetch(`${base}/relay.js`)).text();
    const head = html.indexOf('type: "gilb-bridge-head", status: r.status, contentType: ct');
    expect(head).toBeGreaterThan(0);
    expect(head).toBeLessThan(html.indexOf('type: "gilb-bridge-chunk"'));
    expect(head).toBeLessThan(html.indexOf('type: "gilb-bridge-res"'));
    expect(html).toContain('type: "gilb-bridge-end"');
    expect(html).toContain('ctl.signal.aborted ? "aborted"');
  });

  it("GET /relay.js embeds exactly the allow-list", async () => {
    const html = await (await fetch(`${base}/relay.js`)).text();
    expect(html).toContain(`var ALLOW = ${JSON.stringify([APP, "https://app.example.test"])};`);
  });

  it("GET /relay refuses a wrong Host", async () => {
    const res = await new Promise((resolve, reject) => {
      const r = http.request({ host: "127.0.0.1", port: bridge.port, path: "/relay", headers: { host: "evil.example" } }, (x) => {
        x.resume();
        resolve(x.statusCode);
      });
      r.on("error", reject);
      r.end();
    });
    expect(res).toBe(403);
  });

  it("an allow-listed origin cannot break out of the relay script (now a file; the page has no inline script to break)", async () => {
    const evil = 'https://a.test"</script><script>alert(1)</script>\u2028';
    const hostile = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [evil], workDir: path.join(dir, "work2") });
    await hostile.start();
    try {
      const page = await (await fetch(`http://127.0.0.1:${hostile.port}/relay`)).text();
      expect(page.split("</script>").length).toBe(2); // only our own closing tag, and it closes an empty script tag
      const html = await (await fetch(`http://127.0.0.1:${hostile.port}/relay.js`)).text();
      expect(html).not.toContain("<script>alert");
      expect(html).not.toContain("\u2028");
      expect(html).toContain("\\u003c/script\\u003e");
      const m = /var ALLOW = (.*);\n/.exec(html);
      expect(JSON.parse(m[1])).toEqual([evil]); // still decodes to the exact origin
    } finally {
      await hostile.close();
    }
  });

  it("a relayed request is treated as the page that opened the window: the pairing is bound to it", async () => {
    const res = await fetch(`${base}/v1/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: OWN(), "x-gilb-relay-origin": APP },
      body: JSON.stringify({ code: bridge.pairingCode }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    const { secret } = await res.json();
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    // later relayed for the same page: accepted
    expect((await relayed("/v1/check", OWN(), APP, { method: "POST", headers: { "x-bridge-secret": secret } })).status).toBe(200);
    // a direct request from that same origin: accepted
    expect((await relayed("/v1/check", APP, null, { method: "POST", headers: { "x-bridge-secret": secret } })).status).toBe(200);
    // relayed for a different allowed origin: refused
    expect((await relayed("/v1/check", OWN(), "https://app.example.test", { method: "POST", headers: { "x-bridge-secret": secret } })).status).toBe(401);
  });

  it("refuses x-gilb-relay-origin unless Origin is the bridge's own origin, and refuses own Origin without a listed header", async () => {
    expect((await relayed("/v1/hello", "https://evil.example", APP)).status).toBe(403);
    expect((await relayed("/v1/hello", APP, APP)).status).toBe(403); // an allowed website cannot use it
    expect((await relayed("/v1/check", null, APP, { method: "POST" })).status).toBe(403); // no Origin at all
    // a same-origin GET carries no Origin in a browser: hello alone is let through as an Origin-less (non-browser) call
    expect((await relayed("/v1/hello", null, APP)).status).toBe(200);
    expect((await relayed("/v1/hello", null, APP)).headers.get("access-control-allow-origin")).toBeNull();
    expect((await relayed("/v1/hello", OWN(), null)).status).toBe(403);
    expect((await relayed("/v1/hello", OWN(), "https://evil.example")).status).toBe(403);
    expect((await relayed("/v1/hello", OWN(), "http://localhost:1")).status).toBe(403);
    expect((await relayed("/v1/hello", OWN(), APP)).status).toBe(200);
    // own Origin spelled with the other loopback name does not match the Host
    expect((await relayed("/v1/hello", `http://localhost:${bridge.port}`, APP)).status).toBe(403);
  });

  it("/control/* still refuses any Origin, relayed or not", async () => {
    expect((await relayed("/control/code", OWN(), APP, { headers: { "x-bridge-control": "x" } })).status).toBe(403);
  });

  it("GET /v1/hello reports relay: true", async () => {
    const body = await (await fetch(`${base}/v1/hello`)).json();
    expect(body.relay).toBe(true);
  });
});
