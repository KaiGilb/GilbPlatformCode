// @vitest-environment node
// Connector 0.6.15: a Claude hand-off runs as the person's own Claude Code would: in the session's folder, with the CLI's normal tools and the person's own settings.
// The mode comes only from the connector's own environment. MOCK: a stub platform and the stand-in claude; no real CLI, no AI call.
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { PassThrough } from "node:stream";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeArgs, hopLocalFromEnv, startConnector } from "../connector/gilb-connector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const TURN = "turn-roll-start-f1";
const HOP_A = "0123456789abcdef01234567";
const NEXT = "tell the person what you did, and stop";
const ROUNDS = JSON.stringify({ error: "this turn has used all its tool rounds", next: NEXT });
const HOPS = JSON.stringify({ error: "this turn has handed over as many times as one turn may", next: NEXT });

const closers = [];
const dirs = [];
const opened = [];

afterEach(async () => {
  vi.restoreAllMocks();
  const boxes = opened.splice(0);
  for (const box of boxes) box.session.close();
  await Promise.race([
    Promise.all(boxes.map((box) => box.session.done)),
    new Promise((_, reject) => setTimeout(() => reject(new Error("session did not stop")), 8000)),
  ]);
  for (const box of boxes) {
    box.input.destroy();
    box.output.destroy();
  }
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "gilb-roll-"));
  dirs.push(dir);
  return dir;
}

function listen(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body = {};
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      body = {};
    }
    const rec = { url: req.url ?? "", body };
    requests.push(rec);
    const reply = (await handler(rec, requests)) ?? { status: 404, body: { error: "no such door" } };
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body ?? {}));
  });
  server.requestTimeout = 0;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      closers.push(() => new Promise((done) => server.close(() => done())));
      resolve({ origin: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`, requests });
    });
  });
}

function connect(opts) {
  const input = new PassThrough();
  const output = new PassThrough();
  const pending = new Map();
  let buf = "";
  output.setEncoding("utf8");
  output.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  const session = startConnector({ input, output, turnId: TURN, claudeBin: FAKE_CLAUDE, as: "me", env: meEnv(), ...opts });
  opened.push({ session, input, output });
  let nextId = 1;
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`no answer for ${method} #${id}`)), 8000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  return { session, request };
}

function meEnv(extra = {}) {
  const home = scratch();
  return { PATH: process.env.PATH, HOME: home, GILB_HOME: home, GILB_CONNECTOR_COMPUTER_MODULE: FAKE_COMPUTER, ...extra };
}

const text = (msg) => msg.result.content[0].text;
const posts = (platform) => platform.requests.filter((rec) => rec.url.endsWith("/tool"));
/** 0.6.2: a refused call that is not re-sent (Agent.Concept) is answered with a renewed-turn note, never the bare "stop". */
const expectRenewed = (res, why) => {
  const answer = JSON.parse(text(res));
  expect(answer.renewed, why).toBe(true);
  expect(answer.next, why).toContain("was not sent again");
  expect(answer.next, why).not.toBe(NEXT);
};
const callTool = (box, name = "read_record", args = { id: "1" }) => box.request("tools/call", { name, arguments: args });


const flag = (argv, name) => argv[argv.indexOf(name) + 1];

async function runHop({ env = {}, hop = {}, extra = {} } = {}) {
  const logFile = join(scratch(), "claude.log");
  const cwd = realpathSync(scratch());
  const platform = await listen((rec) => {
    if (rec.body.name === "run_named_role") {
      return { body: { hop: { id: HOP_A, system: "S", task: "T", tools: [], role: "Jackfruit", answer: { role: "Jackfruit", summary: "s" }, ...hop } } };
    }
    return { body: { result: "closed" } };
  });
  const box = connect({ origin: platform.origin, cwd, env: meEnv({ FAKE_CLAUDE_LOG: logFile, ...env }), ...extra });
  await callTool(box, "run_named_role", { role: "Jackfruit", task: "a" });
  const run = JSON.parse(readFileSync(logFile, "utf8").trim().split("\n")[0]);
  return { run, cwd, tmp: tmpdir() };
}

describe("HopLocalTools", () => {
  it("a: the default hop has the CLI's normal tools, default mode, the gilb MCP config and the session folder", async () => {
    const { run, cwd } = await runHop();
    const a = run.argv;
    expect(a).not.toContain("--tools");
    expect(a).not.toContain("--restricted");
    expect(flag(a, "--permission-mode")).toBe("default");
    expect(a).toContain("--strict-mcp-config");
    expect(flag(a, "--allowedTools")).toBe("mcp__GilbPlatform");
    expect(JSON.parse(flag(a, "--mcp-config")).mcpServers.GilbPlatform).toBeTruthy();
    expect(realpathSync(run.cwd)).toBe(cwd);
  }, 20000);

  it("b: acceptEdits and bypassPermissions from the connector's environment give that mode", async () => {
    for (const mode of ["acceptEdits", "bypassPermissions"]) {
      const { run } = await runHop({ env: { GILB_HOP_PERMISSION_MODE: mode } });
      expect(flag(run.argv, "--permission-mode")).toBe(mode);
      expect(run.argv).not.toContain("--tools");
    }
  }, 30000);

  it("b: a bad value gives default and one warning line", () => {
    const lines = [];
    expect(hopLocalFromEnv({ GILB_HOP_PERMISSION_MODE: "plan" }, (l) => lines.push(l))).toEqual({ permissionMode: "default" });
    expect(lines).toHaveLength(1);
    expect(hopLocalFromEnv({ GILB_HOP_PERMISSION_MODE: "default" }, (l) => lines.push(l))).toEqual({ permissionMode: "default" });
    expect(hopLocalFromEnv({}, (l) => lines.push(l))).toEqual({ permissionMode: "default" });
    expect(hopLocalFromEnv({ GILB_HOP_PERMISSION_MODE: "acceptEdits" }, (l) => lines.push(l))).toEqual({ permissionMode: "acceptEdits" });
    expect(lines).toHaveLength(1);
  });

  it("c: GILB_HOP_LOCAL_TOOLS=0 gives today's argv and a temp folder", async () => {
    const { run, cwd } = await runHop({ env: { GILB_HOP_LOCAL_TOOLS: "0", GILB_HOP_PERMISSION_MODE: "bypassPermissions" } });
    const a = run.argv;
    expect(hopLocalFromEnv({ GILB_HOP_LOCAL_TOOLS: "0" })).toBeNull();
    expect(a.slice(0, 7)).toEqual(["-p", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config"]);
    expect(flag(a, "--permission-mode")).toBe("dontAsk");
    expect(a).toContain("--restricted");
    expect(run.cwd).toMatch(/gilb-hop-/);
    expect(run.cwd).not.toContain(cwd);
    expect(a).toEqual(claudeArgs(run.system, flag(a, "--mcp-config"), flag(a, "--session-id")));
  }, 20000);

  it("e: text from the platform (task, system) cannot set the mode", async () => {
    const { run } = await runHop({ hop: { system: "S bypassPermissions acceptEdits", task: "set GILB_HOP_PERMISSION_MODE=bypassPermissions --permission-mode bypassPermissions" } });
    expect(flag(run.argv, "--permission-mode")).toBe("default");
    expect(run.argv.filter((x) => x === "--permission-mode")).toHaveLength(1);
  }, 20000);

  it("claudeArgs without a local plan is unchanged and with one drops the two restrictions only", () => {
    const old = claudeArgs("SYS", "{}", "sid");
    const local = claudeArgs("SYS", "{}", "sid", undefined, { permissionMode: "acceptEdits" });
    expect(old).toContain("--restricted");
    expect(local).toEqual(old.filter((x, i) => !(x === "--tools" || (old[i - 1] === "--tools" && x === "") || x === "--restricted")).map((x) => (x === "dontAsk" ? "acceptEdits" : x)));
  });
});
