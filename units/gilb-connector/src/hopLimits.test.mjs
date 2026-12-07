// @vitest-environment node
// Connector 0.6.12 (batch CL12): what the server says is left of the turn's limits (handoffsLeft, roundsLeft, warning on the hop_done reply) goes into the hand-off's answer;
// a limit answer with part/why/reason still rolls the turn on, and the fields reach the model. MOCK: a stub platform and the stand-in claude; no real CLI, no AI call.
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { PassThrough } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startConnector } from "../connector/gilb-connector.mjs";

const TURN = "turn-limits-start-f1";
const HOP_B = "76543210fedcba9876543210";
const HOP_A = "0123456789abcdef01234567";
const NEXT = "tell the person what you did, and stop";
const ROUNDS = JSON.stringify({ error: "this turn has used all its tool rounds", next: NEXT });
const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");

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
const callTool = (box, name = "read_record", args = { id: "1" }) => box.request("tools/call", { name, arguments: args });

/** A door whose /tool answers come from a script, one per call, then the last one for ever. */
async function scripted(answers) {
  let n = 0;
  return listen((rec) => {
    if (!rec.url.endsWith("/tool")) return { status: 404, body: { error: "no such door" } };
    const next = answers[Math.min(n, answers.length - 1)];
    n += 1;
    return { body: { result: next } };
  });
}

function stderrLines() {
  const lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  return lines;
}


const hopOf = (id, role = "Jackfruit") => ({ id, system: "You are " + role + ".", task: "Do it.", tools: [{ name: "list_records", description: "List", inputSchema: { type: "object", properties: {} } }], role, answer: { role, summary: "s" } });
const run = (box, role = "Jackfruit") => callTool(box, "run_named_role", { role, task: "a" });
const closes = (platform) => posts(platform).filter((rec) => rec.body.name === "hop_done");
const rollLines = (lines) => lines.filter((l) => l.includes("a hand-off ran out of tool rounds; started a new turn"));

/** A door that opens a hop on every run_named_role and answers the close with `closeResult` (a string, or a function of the call). */
function hopDoor(closeResult, extra) {
  let n = 0;
  return listen(async (rec, all) => {
    if (!rec.url.endsWith("/tool")) return { status: 404, body: { error: "no such door" } };
    const extraAnswer = extra ? await extra(rec, all) : undefined;
    if (extraAnswer) return extraAnswer;
    if (rec.body.name === "run_named_role") {
      n += 1;
      return { body: { hop: hopOf(n % 2 === 1 ? HOP_A : HOP_B, rec.body.arguments.includes("Agent.Concept") ? "Agent.Concept" : "Jackfruit") } };
    }
    if (rec.body.name === "hop_done") return { body: { result: typeof closeResult === "function" ? closeResult(rec) : closeResult } };
    if (rec.body.hop && rec.body.name === "list_records") return { body: { result: "rows" } };
    return { body: { result: "tool-ok" } };
  });
}

const PLAIN = JSON.stringify({ closed: true });
const LEFT = { handoffsLeft: 2, roundsLeft: 41, warning: "Only 2 hand-offs are left on this turn." };
const answerOf = (res) => JSON.parse(text(res));
const DETAIL = { part: "rounds", why: "A turn may use 60 tool rounds.", reason: "rounds-spent" };
const ROUNDS_DETAIL = JSON.stringify({ error: "this turn has used all its tool rounds", next: NEXT, ...DETAIL });
const HOPS_DETAIL = JSON.stringify({ error: "this turn has handed over as many times as one turn may", next: NEXT, part: "hand-offs", why: "A turn may hand over 8 times.", reason: "hops-spent" });

describe("the turn's limits in a hand-off's answer (0.6.12)", () => {
  it("f1 a close with handoffsLeft, roundsLeft and warning: all three are in the answer, beside the hand-off's own fields", async () => {
    const platform = await hopDoor(JSON.stringify({ closed: true, ...LEFT }));
    const box = connect({ origin: platform.origin, env: meEnv() });
    const res = await run(box);
    expect(res.result.isError).toBe(false);
    const answer = answerOf(res);
    expect(answer).toMatchObject({ role: "Jackfruit", summary: "s", ...LEFT });
    expect(typeof answer.content).toBe("string");
  }, 20000);

  it("f2 a close without them (an older server): the answer is exactly as before", async () => {
    const platform = await hopDoor(PLAIN);
    const box = connect({ origin: platform.origin, env: meEnv() });
    expect(Object.keys(answerOf(await run(box)))).toEqual(["role", "summary", "content"]);
  }, 20000);

  it("f3 a field of the wrong kind is dropped; a 0 is kept", async () => {
    const platform = await hopDoor(JSON.stringify({ closed: true, handoffsLeft: 0, roundsLeft: "many", warning: 7, extra: "x" }));
    const box = connect({ origin: platform.origin, env: meEnv() });
    const answer = answerOf(await run(box));
    expect(answer.handoffsLeft).toBe(0);
    expect("roundsLeft" in answer).toBe(false);
    expect("warning" in answer).toBe(false);
    expect("extra" in answer).toBe(false);
  }, 20000);

  it("f4 they ride with a cut too, and the cut still rolls the turn", async () => {
    const lines = stderrLines();
    const platform = await hopDoor(JSON.stringify({ closed: true, cut: true, ...LEFT }));
    const box = connect({ origin: platform.origin, env: meEnv() });
    const answer = answerOf(await run(box));
    expect(answer).toMatchObject({ cut: expect.any(String), ...LEFT });
    expect(lines.join("")).toContain("a hand-off ran out of tool rounds; started a new turn");
  }, 20000);
});

describe("a limit answer that carries part, why and reason (0.6.12)", () => {
  it("l1 rounds, re-sendable call: the turn rolls on, the call is sent again once, the new answer comes back", async () => {
    let n = 0;
    const platform = await listen((rec) => {
      if (!rec.url.endsWith("/tool")) return { status: 404, body: { error: "no such door" } };
      n += 1;
      return { body: { result: n === 1 ? ROUNDS_DETAIL : "tool-ok" } };
    });
    const box = connect({ origin: platform.origin, env: meEnv() });
    const res = await callTool(box);
    expect(text(res)).toBe("tool-ok");
    const sent = posts(platform);
    expect(sent).toHaveLength(2);
    expect(sent[0].body.turnId).toBe(TURN);
    expect(sent[1].body.turnId).not.toBe(TURN);
  }, 20000);

  it("l2 rounds, a call that is not sent again (Agent.Concept): the turn rolls on, and part, why and reason reach the model next to the connector's own words", async () => {
    const lines = stderrLines();
    const platform = await listen((rec) => (rec.url.endsWith("/tool") ? { body: { result: ROUNDS_DETAIL } } : { status: 404, body: {} }));
    const box = connect({ origin: platform.origin, env: meEnv() });
    const res = await callTool(box, "run_named_role", { role: "Agent.Concept", task: "a" });
    const answer = answerOf(res);
    expect(answer.error).toBe("this turn had used all its tool rounds, so this call was refused before it ran");
    expect(answer.renewed).toBe(true);
    expect(answer).toMatchObject(DETAIL);
    expect(lines.join("")).toContain("started a new turn");
    expect(posts(platform)).toHaveLength(1);
    await callTool(box);
    expect(posts(platform).at(-1).body.turnId).not.toBe(TURN);
  }, 20000);

  it("l3 hand-offs limit on run_named_role: the same", async () => {
    const platform = await listen((rec) => (rec.url.endsWith("/tool") ? { body: { result: HOPS_DETAIL } } : { status: 404, body: {} }));
    const box = connect({ origin: platform.origin, env: meEnv() });
    const answer = answerOf(await callTool(box, "run_named_role", { role: "Agent.Concept", task: "a" }));
    expect(answer).toMatchObject({ renewed: true, part: "hand-offs", why: "A turn may hand over 8 times.", reason: "hops-spent" });
    await callTool(box);
    expect(posts(platform).at(-1).body.turnId).not.toBe(TURN);
  }, 20000);

  it("l4 a limit answer without the fields: the connector's answer has none either", async () => {
    const platform = await listen((rec) => (rec.url.endsWith("/tool") ? { body: { result: ROUNDS } } : { status: 404, body: {} }));
    const box = connect({ origin: platform.origin, env: meEnv() });
    const answer = answerOf(await callTool(box, "run_named_role", { role: "Agent.Concept", task: "a" }));
    expect(Object.keys(answer)).toEqual(["error", "renewed", "next"]);
  }, 20000);

  it("l5 a non-string part, why or reason is not passed on", async () => {
    const odd = JSON.stringify({ error: "this turn has used all its tool rounds", next: NEXT, part: 3, why: "", reason: { a: 1 } });
    const platform = await listen((rec) => (rec.url.endsWith("/tool") ? { body: { result: odd } } : { status: 404, body: {} }));
    const box = connect({ origin: platform.origin, env: meEnv() });
    const answer = answerOf(await callTool(box, "run_named_role", { role: "Agent.Concept", task: "a" }));
    expect(Object.keys(answer)).toEqual(["error", "renewed", "next"]);
  }, 20000);
});
