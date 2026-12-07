// @vitest-environment node
// read_own_card (connector 0.6.13): one read-only tool, no input, GET <identity origin>/base/ai/own-card, signed like the connector's other platform calls.
// A fake door stands in for the platform; nothing live is called.
import { afterEach, describe, expect, it } from "vitest";
import http from "node:http";
import { PassThrough } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { startConnector } from "../connector/gilb-connector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const CLIENT_ID = "agent-client-own-card";
const TURN = "turn-own-card-ro1";
const AI_VAULT = "https://ai.example.test/vault";
const CARD = "https://ai.example.test/vault/e/06card0000000000000000";
const TOOL = "read_own_card";
const DESCRIPTION = "Read this app's own card (its vault and card address), for example to set a:statedBy on what it writes. No input.";
const REFUSAL = "This route answers only a bound app, about its own card, on the node that holds its vault.";
const PERSON_SENTENCE = "This connector signs in as a person, not as a bound app, so it has no app card.";

const closers = [];
const dirs = [];
const opened = [];

afterEach(async () => {
  const boxes = opened.splice(0);
  for (const box of boxes) box.session.close();
  await Promise.race([Promise.all(boxes.map((box) => box.session.done)), new Promise((_, reject) => setTimeout(() => reject(new Error("session did not stop")), 8000))]);
  for (const box of boxes) {
    box.input.destroy();
    box.output.destroy();
  }
  for (const close of closers.splice(0)) await close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "gilb-own-card-"));
  dirs.push(dir);
  return dir;
}

function listen(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    const type = String(req.headers["content-type"] ?? "");
    let body = {};
    if (type.includes("application/x-www-form-urlencoded")) body = Object.fromEntries(new URLSearchParams(raw));
    else {
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        body = { raw };
      }
    }
    const rec = { method: req.method, url: req.url ?? "", body, raw, headers: req.headers };
    requests.push(rec);
    const reply = (await handler(rec)) ?? { status: 404, body: { error: "no such door" } };
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body ?? {}));
  });
  server.requestTimeout = 0;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      closers.push(() => new Promise((done) => server.close(() => done())));
      resolve({ origin: `http://127.0.0.1:${port}`, requests });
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
  const session = startConnector({ input, output, turnId: TURN, claudeBin: FAKE_CLAUDE, as: "ai", retryDelaysMs: [0, 0], ...opts });
  opened.push({ session, input, output });
  let nextId = 1;
  function request(method, params) {
    const id = nextId++;
    const result = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer for ${method} #${id}`)), 8000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return result;
  }
  return { request };
}

const text = (msg) => msg.result.content[0].text;

function door(ownCard) {
  return async (rec) => {
    if (rec.url.endsWith("/base/client/register")) return { body: { clientId: CLIENT_ID, created: true, confersAuthority: false } };
    if (rec.url.endsWith("/base/oauth/token")) return { body: { access_token: `atk-${randomBytes(8).toString("hex")}`, token_type: "DPoP", expires_in: 300, scope: rec.body.scope } };
    if (rec.url.endsWith("/base/e/first-use")) return { status: 404, body: { error: "not_found" } };
    if (rec.url.endsWith("/context")) return { body: { system: `That person is identified as: ${AI_VAULT}. Tools follow.`, tools: [{ name: "list_vaults", description: "List.", inputSchema: { type: "object", properties: {} } }] } };
    if (rec.url.endsWith("/tool")) return { body: { result: "tool-ok" } };
    if (rec.url.split("?")[0].endsWith("/base/ai/own-card")) return ownCard(rec);
    return { status: 404, body: { error: "no such door" } };
  };
}

async function bound(ownCard) {
  const home = scratch();
  const platform = await listen(door(ownCard));
  const box = connect({ origin: platform.origin, env: { PATH: process.env.PATH, HOME: home, GILB_HOME: home, GILB_CONNECTOR_HOME: home } });
  return { platform, box };
}

async function person(ownCard) {
  const home = scratch();
  const platform = await listen(door(ownCard));
  const box = connect({ as: "me", origin: platform.origin, env: { PATH: process.env.PATH, HOME: home, GILB_HOME: home, GILB_CONNECTOR_COMPUTER_MODULE: FAKE_COMPUTER } });
  return { platform, box };
}

const cardCalls = (platform) => platform.requests.filter((r) => r.url.split("?")[0].endsWith("/base/ai/own-card"));
const authNames = (rec) => Object.keys(rec.headers).filter((n) => n === "authorization" || n === "dpop").sort();

describe("read_own_card", () => {
  it("o1 is listed with no properties, and the short description", async () => {
    const { box } = await bound(() => ({ body: { vault: AI_VAULT, card: CARD } }));
    const listed = await box.request("tools/list", {});
    const tool = listed.result.tools.find((t) => t.name === TOOL);
    expect(tool.description).toBe(DESCRIPTION);
    expect(tool.inputSchema).toEqual({ type: "object", properties: {}, additionalProperties: false });
  });

  it("o2 a bound AI gets exactly {vault, card}, even when the route says more", async () => {
    const { platform, box } = await bound(() => ({ body: { vault: AI_VAULT, card: CARD, principal: "p", secret: "s" } }));
    const call = await box.request("tools/call", { name: TOOL, arguments: {} });
    expect(call.result.isError).toBe(false);
    expect(JSON.parse(text(call))).toEqual({ vault: AI_VAULT, card: CARD });
    expect(Object.keys(JSON.parse(text(call))).sort()).toEqual(["card", "vault"]);
    expect(cardCalls(platform)).toHaveLength(1);
  });

  it("o3 the request is a GET with no query and no body, and carries the same auth header names as a platform call", async () => {
    const { platform, box } = await bound(() => ({ body: { vault: AI_VAULT, card: CARD } }));
    await box.request("tools/call", { name: TOOL, arguments: {} });
    const [rec] = cardCalls(platform);
    expect(rec.method).toBe("GET");
    expect(rec.url).toBe("/base/ai/own-card");
    expect(rec.url.includes("?")).toBe(false);
    expect(rec.raw).toBe("");
    const ctx = platform.requests.find((r) => r.url.endsWith("/context"));
    expect(authNames(rec)).toEqual(["authorization", "dpop"]);
    expect(authNames(rec)).toEqual(authNames(ctx));
  });

  it("o4 any input is refused and nothing is sent", async () => {
    const { platform, box } = await bound(() => ({ body: { vault: AI_VAULT, card: CARD } }));
    for (const args of [{ vault: "https://other.example.test/vault" }, { x: 1 }, "abc"]) {
      const call = await box.request("tools/call", { name: TOOL, arguments: args });
      expect(call.result.isError).toBe(true);
      expect(text(call)).toContain("takes no input");
    }
    expect(cardCalls(platform)).toHaveLength(0);
  });

  it("o5 a 403 in person mode gives the message and the person sentence", async () => {
    const { box } = await person(() => ({ status: 403, body: { error: "Forbidden", message: REFUSAL } }));
    const call = await box.request("tools/call", { name: TOOL, arguments: {} });
    expect(call.result.isError).toBe(true);
    expect(text(call)).toBe(`${REFUSAL} ${PERSON_SENTENCE}`);
  });

  it("o6 a 403 in AI mode passes the message on unchanged", async () => {
    const { box } = await bound(() => ({ status: 403, body: { error: "Forbidden", message: REFUSAL } }));
    const call = await box.request("tools/call", { name: TOOL, arguments: {} });
    expect(call.result.isError).toBe(true);
    expect(text(call)).toBe(REFUSAL);
  });

  it("o7 401 gives 'not signed in'", async () => {
    const { box } = await bound(() => ({ status: 401, body: { error: "Unauthorized" } }));
    const call = await box.request("tools/call", { name: TOOL, arguments: {} });
    expect(call.result.isError).toBe(true);
    expect(text(call)).toBe("not signed in");
  });

  it("o8 503 gives 'your card could not be read; nothing was made'", async () => {
    const { box } = await bound(() => ({ status: 503, body: { error: "OwnCardUnreadable" } }));
    const call = await box.request("tools/call", { name: TOOL, arguments: {} });
    expect(call.result.isError).toBe(true);
    expect(text(call)).toBe("your card could not be read; nothing was made");
  });

  it("o9 a reply without a vault and card is not passed on as a card", async () => {
    const { box } = await bound(() => ({ body: { hello: "world" } }));
    const call = await box.request("tools/call", { name: TOOL, arguments: {} });
    expect(call.result.isError).toBe(true);
    expect(text(call)).not.toContain("world");
  });
});
