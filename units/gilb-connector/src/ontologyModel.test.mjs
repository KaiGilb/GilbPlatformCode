// @vitest-environment node
// W1 (S.OntologyWriterModel.RunnerRule), connector 0.6.16: a hand-off whose tools write ontology runs on Opus (Claude) or the newest Sol of Codex's own list.
// Hermetic: the stand-in claude and codex are run; no real CLI, no AI call.
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { PassThrough } from "node:stream";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ONTOLOGY_LIST_UNREADABLE, ONTOLOGY_NO_SOL, newestSol, readCodexModelIds, startConnector, writesOntology } from "../connector/gilb-connector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_CODEX = join(HERE, "fake-codex.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const TURN = "turn-codex-hop-f1";
const HOP_A = "0123456789abcdef01234567";
const SYSTEM = "You are Agent.Outcome. Say \"hi\" \\ and keep the secret-system-text out of argv.";
const NOT_CHATGPT = "Codex is not signed in with ChatGPT, so the hand-off was stopped. Run: codex login and choose Sign in with ChatGPT.";
const DOCTOR_FAILED = "Could not run codex doctor, so the hand-off was stopped.";
const FEATURES_UNKNOWN = "This Codex version's feature list is not one the connector knows, so the hand-off was stopped.";
const NO_FEATURES = "Could not read Codex's feature list, so the hand-off was stopped.";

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
  const dir = mkdtempSync(join(tmpdir(), "gilb-codex-"));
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
  const session = startConnector({ input, output, turnId: TURN, claudeBin: FAKE_CLAUDE, codexBin: FAKE_CODEX, hopCli: "codex", as: "me", env: meEnv(), ...opts });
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
const callTool = (box, name, args) => box.request("tools/call", { name, arguments: args });
const readLog = (file) =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
    : [];
function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}
const execs = (file) => readLog(file).filter((row) => row.event === "exec");

function stderrLines() {
  const lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  return lines;
}

const MINT = { name: "mint_term", description: "Mint", inputSchema: { type: "object", properties: {} } };
const READ = { name: "list_records", description: "List", inputSchema: { type: "object", properties: {} } };
const LIVE_LIST = ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-luna"];
const WRONG = (m) => `Ontology is written only with Opus, and this computer's Claude Code started ${m} instead. Nothing was written.`;

const hopOf = (role, tools, task = "go") => ({ id: HOP_A, system: SYSTEM, task, tools, role, answer: { role, summary: "s" } });

/** A platform that hands off `tools` for run_named_role calls of `role`. */
async function door(role, tools) {
  return listen((rec) => {
    if (!rec.url.endsWith("/tool")) return { status: 404, body: { error: "no such door" } };
    if (rec.body.name === "run_named_role") return { body: { hop: hopOf(role, tools) } };
    if (rec.body.name === "hop_done") return { body: { result: JSON.stringify({ closed: true }) } };
    return { body: { result: "tool-ok" } };
  });
}

/** Opens a connector once and lets the test make several hand-offs. */
async function open({ cli, role = "Agent.Concept", tools = [MINT], env = {}, ...opts }) {
  const lines = stderrLines();
  const dir = scratch();
  const codexLog = join(dir, "codex.log");
  const claudeLog = join(dir, "claude.log");
  const platform = await door(role, tools);
  const box = connect({ origin: platform.origin, hopCli: cli, env: meEnv({ FAKE_CODEX_LOG: codexLog, FAKE_CLAUDE_LOG: claudeLog, ...env }), ...opts });
  const hand = () => callTool(box, "run_named_role", { role, task: "a" });
  return { hand, codexLog, claudeLog, lines, dir };
}
const claudeRuns = (file) => readLog(file).filter((row) => row.event === "run");
const modelOf = (argv) => (argv.includes("--model") ? argv[argv.indexOf("--model") + 1] : undefined);
const appServers = (file) => readLog(file).filter((row) => row.event === "app-server");

describe("newestSol and writesOntology", () => {
  it("6.10 beats 6.2 beats 6; junk and empty are ignored", () => {
    expect(newestSol(["gpt-6-sol", "gpt-6.2-sol", "gpt-6.10-sol"])).toBe("gpt-6.10-sol");
    expect(newestSol(LIVE_LIST)).toBe("gpt-6.2-sol");
    expect(newestSol(["gpt-6.3-astra", "sol", "gpt-6.-sol", 4, null])).toBeUndefined();
    expect(newestSol([])).toBeUndefined();
  });
  it("the four tools, by name or function.name; nothing else", () => {
    for (const n of ["mint_term", "mint_taxa", "change_term", "refuse_term"]) {
      expect(writesOntology([{ name: n }])).toBe(true);
      expect(writesOntology([{ function: { name: n } }])).toBe(true);
    }
    expect(writesOntology([{ name: "list_records" }, null, 4])).toBe(false);
    expect(writesOntology(undefined)).toBe(false);
  });
});

describe("a Claude hand-off that writes ontology", () => {
  it("--hop-model haiku: the Concept hand-off runs --model opus, another hand-off still haiku", async () => {
    const concept = await open({ cli: "claude", hopModel: "haiku" });
    const res = await concept.hand();
    expect(res.result.isError).toBe(false);
    expect(modelOf(claudeRuns(concept.claudeLog)[0].argv)).toBe("opus");
    const other = await open({ cli: "claude", role: "Agent.Outcome", tools: [READ], hopModel: "haiku" });
    expect((await other.hand()).result.isError).toBe(false);
    expect(modelOf(claudeRuns(other.claudeLog)[0].argv)).toBe("haiku");
  }, 30000);
  it("no --hop-model: the ontology hand-off has --model opus, the other has no --model at all", async () => {
    const concept = await open({ cli: "claude" });
    await concept.hand();
    expect(modelOf(claudeRuns(concept.claudeLog)[0].argv)).toBe("opus");
    const other = await open({ cli: "claude", role: "Agent.Outcome", tools: [READ] });
    await other.hand();
    expect(claudeRuns(other.claudeLog)[0].argv).not.toContain("--model");
  }, 30000);
  it("a role that is not called Concept but is offered refuse_term is forced too", async () => {
    const run = await open({ cli: "claude", role: "Agent.Other", tools: [{ name: "refuse_term" }], hopModel: "sonnet" });
    await run.hand();
    expect(modelOf(claudeRuns(run.claudeLog)[0].argv)).toBe("opus");
  }, 30000);
  it("the guard: Claude Code says it started haiku or sonnet -> stopped, plain words, the run is ended", async () => {
    for (const started of ["claude-haiku-4-5", "Sonnet"]) {
      const run = await open({ cli: "claude", env: { FAKE_CLAUDE_INIT_MODEL: started } });
      const res = await run.hand();
      expect(res.result.isError).toBe(true);
      expect(JSON.parse(text(res)).reason).toBe(WRONG(started));
      const pid = claudeRuns(run.claudeLog)[0].pid;
      await sleep(300);
      expect(processAlive(pid)).toBe(false);
    }
  }, 30000);
  it("the guard does not touch a hand-off that does not write ontology, nor an opus start", async () => {
    const other = await open({ cli: "claude", role: "Agent.Outcome", tools: [READ], env: { FAKE_CLAUDE_INIT_MODEL: "claude-haiku-4-5" } });
    expect((await other.hand()).result.isError).toBe(false);
    const ok = await open({ cli: "claude", env: { FAKE_CLAUDE_INIT_MODEL: "claude-opus-5-5" } });
    expect((await ok.hand()).result.isError).toBe(false);
  }, 30000);
});

describe("a Codex hand-off that writes ontology", () => {
  it("argv has -m gpt-6.2-sol from the live list, even with --hop-model set; the list is read once for the connector's life", async () => {
    const run = await open({ cli: "codex", hopModel: "gpt-6.3-astra", env: { FAKE_CODEX_MODELS: JSON.stringify(LIVE_LIST) } });
    const first = await run.hand();
    expect(first.result.isError).toBe(false);
    const second = await run.hand();
    expect(second.result.isError).toBe(false);
    const rows = execs(run.codexLog);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const i = row.argv.indexOf("-m");
      expect(row.argv.slice(i, i + 2)).toEqual(["-m", "gpt-6.2-sol"]);
      expect(row.argv.filter((a) => a === "-m")).toHaveLength(1);
    }
    expect(appServers(run.codexLog)).toHaveLength(1);
  }, 40000);
  it("the protocol: initialize, initialized, model/list, in that order", async () => {
    const run = await open({ cli: "codex" });
    await run.hand();
    const ins = readLog(run.codexLog).filter((r) => r.event === "app-server-in").map((r) => r.msg);
    expect(ins.map((m) => m.method)).toEqual(["initialize", "initialized", "model/list"]);
    expect(ins[0].id).toBe(1);
    expect(ins[0].params.clientInfo.name).toBeTruthy();
    expect(ins[2]).toMatchObject({ id: 2, params: {} });
  }, 30000);
  it("follows the paging cursor", async () => {
    const run = await open({ cli: "codex", env: { FAKE_CODEX_MODELS: JSON.stringify(LIVE_LIST), FAKE_CODEX_MODELS_PAGE: "2" } });
    expect((await run.hand()).result.isError).toBe(false);
    expect(execs(run.codexLog)[0].argv).toContain("gpt-6.2-sol");
  }, 30000);
  it("a hop that does not write ontology: no list is read, no -m unless --hop-model", async () => {
    const run = await open({ cli: "codex", role: "Agent.Outcome", tools: [READ] });
    await run.hand();
    expect(appServers(run.codexLog)).toHaveLength(0);
    expect(execs(run.codexLog)[0].argv).not.toContain("-m");
    const withModel = await open({ cli: "codex", role: "Agent.Outcome", tools: [READ], hopModel: "gpt-6.1-terra" });
    await withModel.hand();
    expect(execs(withModel.codexLog)[0].argv.slice(-3)).toEqual(["-m", "gpt-6.1-terra", "-"]);
  }, 30000);
  it("no sol: the run does not start, nothing is written, plain words", async () => {
    const run = await open({ cli: "codex", env: { FAKE_CODEX_MODELS: JSON.stringify(["gpt-6.3-astra", "gpt-6.1-terra"]) } });
    const res = await run.hand();
    expect(res.result.isError).toBe(true);
    expect(JSON.parse(text(res)).reason).toBe(ONTOLOGY_NO_SOL);
    expect(execs(run.codexLog)).toHaveLength(0);
    // The platform was never asked to write anything: only the hand-off and its closing.
  }, 30000);
  it("an unreadable list, then readable on the next call (a failure is not kept)", async () => {
    const once = join(scratch(), "failed-once");
    const run = await open({ cli: "codex", env: { FAKE_CODEX_MODELS_FAIL: "exit", FAKE_CODEX_MODELS_FAIL_ONCE: once } });
    const first = await run.hand();
    expect(first.result.isError).toBe(true);
    expect(JSON.parse(text(first)).reason).toBe(ONTOLOGY_LIST_UNREADABLE);
    expect(execs(run.codexLog)).toHaveLength(0);
    const second = await run.hand();
    expect(second.result.isError).toBe(false);
    expect(execs(run.codexLog)[0].argv).toContain("gpt-6.2-sol");
    expect(appServers(run.codexLog)).toHaveLength(2);
  }, 40000);
  it("an error answer or garbage on the wire is unreadable too", async () => {
    for (const fail of ["error", "garbage"]) {
      const run = await open({ cli: "codex", env: { FAKE_CODEX_MODELS_FAIL: fail } });
      const res = await run.hand();
      // garbage lines are skipped and the real answer is read; an error answer is a failure
      if (fail === "error") expect(JSON.parse(text(res)).reason).toBe(ONTOLOGY_LIST_UNREADABLE);
      else expect(res.result.isError).toBe(false);
    }
  }, 40000);
  it("no program of the list reader is left behind, after success or failure", async () => {
    for (const env of [{}, { FAKE_CODEX_MODELS_FAIL: "error" }]) {
      const run = await open({ cli: "codex", env });
      await run.hand();
      const pids = appServers(run.codexLog).map((r) => r.pid);
      expect(pids).toHaveLength(1);
      await sleep(400);
      expect(processAlive(pids[0])).toBe(false);
    }
  }, 40000);
});

describe("readCodexModelIds", () => {
  const spawnCmd = { command: process.execPath, prefixArgs: [FAKE_CODEX] };
  it("a program that never answers: null at the time limit, and the program is ended", async () => {
    const logFile = join(scratch(), "c.log");
    const started = Date.now();
    const ids = await readCodexModelIds(spawnCmd, { ...process.env, FAKE_CODEX_LOG: logFile, FAKE_CODEX_MODELS_FAIL: "hang" }, new AbortController().signal, 400);
    expect(ids).toBeNull();
    expect(Date.now() - started).toBeLessThan(3000);
    await sleep(300);
    const pid = readLog(logFile).find((r) => r.event === "app-server").pid;
    expect(processAlive(pid)).toBe(false);
  }, 15000);
  it("an abort ends it at once with null and the program is gone", async () => {
    const logFile = join(scratch(), "c.log");
    const ctl = new AbortController();
    const pending = readCodexModelIds(spawnCmd, { ...process.env, FAKE_CODEX_LOG: logFile, FAKE_CODEX_MODELS_FAIL: "hang" }, ctl.signal, 5000);
    await sleep(300);
    ctl.abort();
    expect(await pending).toBeNull();
    await sleep(300);
    expect(processAlive(readLog(logFile).find((r) => r.event === "app-server").pid)).toBe(false);
    expect(await readCodexModelIds(spawnCmd, process.env, ctl.signal, 1000)).toBeNull();
  }, 15000);
  it("a program that cannot start gives null", async () => {
    expect(await readCodexModelIds({ command: join(scratch(), "nope"), prefixArgs: [] }, process.env, new AbortController().signal, 1000)).toBeNull();
  });
  it("gives the ids of all pages", async () => {
    expect(await readCodexModelIds(spawnCmd, { ...process.env, FAKE_CODEX_MODELS: JSON.stringify(LIVE_LIST), FAKE_CODEX_MODELS_PAGE: "4" }, new AbortController().signal, 5000)).toEqual(LIVE_LIST);
  }, 15000);
});
