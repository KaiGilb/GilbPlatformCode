// @vitest-environment node
// U1: the page's `message` carries `replyStats` (the "Last reply" figures) cut down from the CLI's result line. MOCK fake CLI; the real CLI is UNPROVEN.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, replyStats } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";

const entry = (o = {}) => ({ inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40, thinkingTokens: 5, webSearchRequests: 1, costUSD: 9, contextWindow: 1000000, canonicalModel: "x", ...o });
const line = (o = {}) => ({
  type: "result", duration_ms: 4321, ttft_ms: 987, num_turns: 3, total_cost_usd: 0.123456, session_id: "sid-LEAK", uuid: "uuid-LEAK",
  usage: { server_tool_use: { web_search_requests: 2, web_fetch_requests: 1 } },
  subagent_stats: { spawned: 2, agent_id: "a-LEAK" },
  model_usage_since_last_result: { "claude-sonnet-5-5": entry({ outputTokens: 900 }) },
  modelUsage: { "claude-sonnet-5-5": entry({ outputTokens: 5000 }) },
  ...o,
});
const GOODMODEL = { model: "claude-sonnet-5-5", inputTokens: 10, outputTokens: 900, cacheReadInputTokens: 30, cacheCreationInputTokens: 40, thinkingTokens: 5, webSearchRequests: 1 };

describe("replyStats (pure)", () => {
  it("a good line gives the figures and only the figures", () => {
    const s = replyStats(line());
    expect(s).toEqual({ durationMs: 4321, ttftMs: 987, numTurns: 3, helpersStarted: 2, webSearches: 2, webFetches: 1, apiPriceUsd: 0.1235, models: [GOODMODEL] });
    expect(Object.keys(s).sort()).toEqual(["apiPriceUsd", "durationMs", "helpersStarted", "models", "numTurns", "ttftMs", "webFetches", "webSearches"]);
    expect(Object.keys(s.models[0]).sort()).toEqual(["cacheCreationInputTokens", "cacheReadInputTokens", "inputTokens", "model", "outputTokens", "thinkingTokens", "webSearchRequests"]);
    expect(JSON.stringify(s)).not.toMatch(/LEAK|costUSD|contextWindow|canonicalModel/);
  });
  it("model_usage_since_last_result is preferred over modelUsage; modelUsage only when the first is not an object", () => {
    expect(replyStats(line()).models[0].outputTokens).toBe(900);
    expect(replyStats(line({ model_usage_since_last_result: undefined })).models[0].outputTokens).toBe(5000);
    expect(replyStats(line({ model_usage_since_last_result: "nope" })).models[0].outputTokens).toBe(5000);
    // an empty object is still an object: no model entry, the rest stays
    const empty = replyStats(line({ model_usage_since_last_result: {} }));
    expect(empty.models).toEqual([]);
    expect(empty.durationMs).toBe(4321);
  });
  it("a bad count is left out, never replaced; a model entry with no valid count is dropped", () => {
    const s = replyStats(line({
      duration_ms: -1, ttft_ms: 1.5, num_turns: "3", total_cost_usd: -2, subagent_stats: { spawned: 1e10 },
      usage: { server_tool_use: { web_search_requests: 2, web_fetch_requests: NaN } },
      model_usage_since_last_result: { "claude-sonnet-5-5": entry({ inputTokens: "10", outputTokens: -1, cacheReadInputTokens: 1e9 + 1, cacheCreationInputTokens: 1.5, thinkingTokens: 7, webSearchRequests: undefined }), "claude-haiku-5-5": entry({ inputTokens: "x", outputTokens: "x", cacheReadInputTokens: "x", cacheCreationInputTokens: "x", thinkingTokens: "x", webSearchRequests: "x" }) },
    }));
    expect(s).toEqual({ webSearches: 2, models: [{ model: "claude-sonnet-5-5", thinkingTokens: 7 }] });
    expect(replyStats(line({ duration_ms: 172800001 })).durationMs).toBeUndefined();
    expect(replyStats(line({ duration_ms: 172800000 })).durationMs).toBe(172800000);
    expect(replyStats(line({ total_cost_usd: 100001 })).apiPriceUsd).toBeUndefined();
    expect(replyStats(line({ total_cost_usd: 0 })).apiPriceUsd).toBe(0);
  });
  it("a model id outside the pattern is dropped", () => {
    const bad = ["bad model!", "", "x".repeat(81), "a/b", "ünï", "m\n"];
    const mu = { "claude-sonnet-5-5[1m]": entry(), "ok.id_1-2": entry({ outputTokens: 1 }) };
    for (const b of bad) mu[b] = entry({ outputTokens: 99999 });
    const s = replyStats(line({ model_usage_since_last_result: mu }));
    expect(s.models.map((m) => m.model)).toEqual(["claude-sonnet-5-5[1m]", "ok.id_1-2"]);
  });
  it("at most 8 models, the largest output first, then by name", () => {
    const mu = {};
    for (let i = 0; i < 12; i++) mu["m" + String.fromCharCode(97 + i)] = entry({ outputTokens: i < 3 ? 500 : i });
    const s = replyStats(line({ model_usage_since_last_result: mu }));
    expect(s.models).toHaveLength(8);
    expect(s.models.slice(0, 3).map((m) => m.model)).toEqual(["ma", "mb", "mc"]);
    expect(s.models[3].model).toBe("ml");
    expect(s.models[3].outputTokens).toBe(11);
  });
  it("nothing valid gives undefined", () => {
    expect(replyStats({ type: "result" })).toBeUndefined();
    expect(replyStats(line({ duration_ms: "x", ttft_ms: null, num_turns: null, total_cost_usd: "x", usage: null, subagent_stats: [], model_usage_since_last_result: null, modelUsage: [] }))).toBeUndefined();
    expect(replyStats(undefined)).toBeUndefined();
    expect(replyStats(null)).toBeUndefined();
    expect(replyStats("x")).toBeUndefined();
  });
  it("unknown fields never appear, at any level", () => {
    const s = replyStats(line({ extra: 1, usage: { server_tool_use: { web_search_requests: 1, web_fetch_requests: 1, other: 5 }, input_tokens: 5 }, subagent_stats: { spawned: 1, secret: "x" }, model_usage_since_last_result: { "claude-sonnet-5-5": entry({ __proto__x: 1, sessionId: "s", uuid: "u" }) } }));
    expect(Object.keys(s).sort()).toEqual(["apiPriceUsd", "durationMs", "helpersStarted", "models", "numTurns", "ttftMs", "webFetches", "webSearches"]);
    expect(Object.keys(s.models[0]).sort()).toEqual(["cacheCreationInputTokens", "cacheReadInputTokens", "inputTokens", "model", "outputTokens", "thinkingTokens", "webSearchRequests"]);
    expect(JSON.stringify(s)).not.toMatch(/sessionId|uuid|secret|extra|other/);
  });
});

let dir;
let bridge;
let base;
async function start() {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-replystats-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws, codePlatform: "darwin", codeEnvExtraPrefixes: ["FAKE_"], env: { ...process.env } });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  return (await res.json()).secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
});
async function turn(secret, body, onTool) {
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", tools: [{ name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } }], ...body }),
  });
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
      if (ev === "tool_request" && onTool) {
        const r = await onTool(parsed, turnId);
        await fetch(`${base}/v1/tool-result`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId, id: parsed.id, ...r }) });
      }
    }
  }
  return { status: res.status, events };
}
const msg = (r) => r.events.find((e) => e[0] === "message")[1];

describe("replyStats through the fake CLI (MOCK)", () => {
  it("the person's message carries exactly the expected figures, no session id or uuid", async () => {
    const secret = await start();
    const m = msg(await turn(secret, { prompt: "REPLYSTATS go" }));
    expect(m.replyStats).toEqual({
      durationMs: 4321, ttftMs: 987, numTurns: 3, helpersStarted: 2, webSearches: 2, webFetches: 1, apiPriceUsd: 0.1235,
      models: [
        { model: "fake-model", inputTokens: 1300, outputTokens: 900, cacheReadInputTokens: 51000, thinkingTokens: 55, webSearchRequests: 2 },
        { model: "claude-haiku-5-5", outputTokens: 18, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
      ],
    });
    expect(Object.keys(m.replyStats).sort()).toEqual(["apiPriceUsd", "durationMs", "helpersStarted", "models", "numTurns", "ttftMs", "webFetches", "webSearches"]);
    const s = JSON.stringify(m.replyStats);
    expect(s).not.toMatch(/LEAK|bad model|sessionId|session_id|uuid|costUSD|total_cost/);
    // the existing usage summary is unchanged and still from modelUsage
    expect(m.usage.outputTokens).toBe(340);
  });
  it("another prompt keeps its old result: the figures come from the fields that result already had", async () => {
    const secret = await start();
    const m = msg(await turn(secret, { prompt: "hello" }));
    expect(m.replyStats).toEqual({ durationMs: 17, numTurns: 1, apiPriceUsd: 0.42, models: [{ model: "fake-model", inputTokens: 1200, outputTokens: 340, cacheReadInputTokens: 50000, cacheCreationInputTokens: 2000 }] });
    expect(m.usage.outputTokens).toBe(340);
  });
  it("a hand-off's message carries none", async () => {
    const secret = await start();
    let nested;
    const parent = await turn(secret, { prompt: "CALLTOOL REPLYSTATS please" }, async (_req, turnId) => {
      nested = await turn(secret, { parentTurnId: turnId, system: "You are Agent.Outcome.", tools: [{ name: "read_record", description: "d", inputSchema: { type: "object", properties: {} } }], prompt: "REPLYSTATS the task" });
      return { result: "{}", isError: false };
    });
    expect(msg(parent)).toHaveProperty("replyStats");
    expect(msg(nested)).not.toHaveProperty("replyStats");
    expect(msg(nested).content).toBe("echo: REPLYSTATS the task");
  });
});
