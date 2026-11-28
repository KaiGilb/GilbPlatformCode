// @vitest-environment node
/**
 * @file Bridge 0.4.1: the context reading that GilbApp's meter and automatic fresh start rest on.
 *
 * Why: GilbApp chats started fresh after about 4 turns (Chat.TurnsBeforeFreshStart, Kai 2026-11-29). Measured on the real
 * CLI (claude -p --model fable, 2026-11-29): a resumed process whose session had a finished background task sends a result
 * with num_turns 0 BEFORE any assistant step, and a task that ends while the process runs gives a second result followed by
 * more steps. result.modelUsage on --resume is the whole session's sum (the saved cost state is restored) and carries a key
 * per model, the helper model included. Up to 0.4.0 the bridge stopped reading steps at the first result, so the last step
 * was missing or stale, and it then sent the session's summed counts: 1,267,310 tokens against a 1,000,000 window.
 *
 * The turns below replay the token numbers of GilbApp sessions ca164ed8 and 5db94a28 (numbers only, read with Kai's leave),
 * with the model ids of this hermetic stand-in (fake-model; helper-model for the helper).
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";

let dir;
let bridge;
let base;
let logged;

async function start() {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-fresh-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  logged = [];
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE,
    allowedOrigins: [APP],
    workDir: path.join(dir, "work"),
    home: dir,
    workspace: ws,
    codePlatform: "darwin",
    codeEnvExtraPrefixes: ["FAKE_"],
    env: { ...process.env },
    log: (line) => logged.push(line),
  });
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

/** The final message of one chat turn whose stand-in replays `stream` after its init and ends with `modelUsage`. */
async function replay(secret, stream, modelUsage) {
  const prompt = `FAKESTREAM:${JSON.stringify(stream)}\nFAKEMODELUSAGE:${JSON.stringify(modelUsage)}`;
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", tools: [], prompt }),
  });
  expect(res.status).toBe(200);
  let message = null;
  for (const block of (await res.text()).split("\n\n")) {
    const ev = /event: (.*)/.exec(block)?.[1];
    const data = /data: (.*)/.exec(block)?.[1];
    if (ev === "message" && data) message = JSON.parse(data);
  }
  expect(message).not.toBeNull();
  return message;
}

const W = 1000000;
const init = { type: "system", subtype: "init", model: "fake-model", apiKeySource: "none", tools: [], mcp_servers: [] };
const notification = { type: "system", subtype: "task_notification" };
const step = ([input, read, create], model = "fake-model") => ({
  type: "assistant",
  parent_tool_use_id: null,
  message: { model, content: [{ type: "text", text: "x" }], usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: create, output_tokens: 1 } },
});
const counts = (inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens, contextWindow = W) => ({ inputTokens, outputTokens, cacheReadInputTokens, cacheCreationInputTokens, contextWindow });
const midResult = (modelUsage) => ({ type: "result", subtype: "success", is_error: false, num_turns: 0, result: "", modelUsage });
const context = (u) => (u.inputTokens ?? 0) + (u.cacheReadInputTokens ?? 0) + (u.cacheCreationInputTokens ?? 0);

// ca164ed8, the process of 2026-11-28T17:56Z: notification first, 4 steps, a second notification, 2 steps.
const CA_STREAM = [
  notification,
  midResult({ "fake-model": counts(28, 10607, 497735, 161449), "helper-model": counts(86181, 5954, 0, 0) }),
  init,
  step([4, 0, 73202]),
  step([2, 73202, 5926]),
  step([2, 79128, 2715]),
  step([2, 81843, 798]),
  { type: "result", subtype: "success", is_error: false, num_turns: 4, result: "", modelUsage: { "fake-model": counts(38, 14494, 731908, 244090), "helper-model": counts(86181, 5954, 0, 0) } },
  notification,
  init,
  step([4, 82641, 12490]),
  step([2, 95131, 11034]),
];
const CA_FINAL = { "fake-model": counts(50, 52477, 947104, 320156), "helper-model": counts(86181, 5954, 0, 0) };

// 5db94a28, the process of 2026-11-27T20:18Z: notification first, then 3 steps.
const DB_STREAM = [
  notification,
  midResult({ "fake-model": counts(76, 30817, 2128882, 374046), "helper-model": counts(64036, 11340, 26931, 33931) }),
  init,
  step([4, 0, 135195]),
  step([2, 135195, 4270]),
  step([2, 139465, 397]),
];
const DB_FINAL = { "fake-model": counts(88, 33905, 2403542, 546555), "helper-model": counts(64036, 11340, 26931, 33931) };

describe("bridge context reading (0.4.1)", () => {
  // Spec: Chat.TurnsBeforeFreshStart — the meter reads the main model's LAST step: 106,167 of 1,000,000 is 10.6%, not a fresh start.
  it("a resumed turn that starts with a finished task's result reports the last step, not the session's sum", async () => {
    const secret = await start();
    const m = await replay(secret, CA_STREAM, CA_FINAL);
    expect(m.usage).toMatchObject({ model: "fake-model", contextWindow: W, inputTokens: 2, cacheReadInputTokens: 95131, cacheCreationInputTokens: 11034 });
    expect(context(m.usage)).toBe(106167);
    expect(((100 * context(m.usage)) / m.usage.contextWindow).toFixed(1)).toBe("10.6");
  });

  // Spec: Chat.TurnsBeforeFreshStart — 139,864 of 1,000,000 (14%).
  it("the 5db94a28 turn reports 139,864", async () => {
    const secret = await start();
    const m = await replay(secret, DB_STREAM, DB_FINAL);
    expect(context(m.usage)).toBe(139864);
    expect(m.usage.contextWindow).toBe(W);
  });

  // Spec: Chat.TurnsBeforeFreshStart — a step after a mid-turn result still counts: the context at the END of the turn.
  it("a step after a mid-turn result replaces the step before it", async () => {
    const secret = await start();
    const m = await replay(
      secret,
      [step([2, 0, 102366]), step([2, 123118, 3805]), { type: "result", subtype: "success", is_error: false, num_turns: 2, result: "", modelUsage: DB_FINAL }, notification, init, step([2, 138327, 3630])],
      DB_FINAL,
    );
    expect(context(m.usage)).toBe(141959);
  });

  // Spec: Chat.TurnsBeforeFreshStart — near the top of the window the reading is still the last step (the app fires at 90%).
  it("900,001 tokens in the last step are reported as 900,001", async () => {
    const secret = await start();
    const m = await replay(secret, [step([1, 899000, 1000])], { "fake-model": counts(5, 9, 5000000, 900000) });
    expect(context(m.usage)).toBe(900001);
    expect(m.usage.contextWindow).toBe(W);
  });

  // Spec: Chat.TurnsBeforeFreshStart — only the main model counts; a helper model's key never gives the window or the counts.
  it("with two models in modelUsage, only the reported model's key is used", async () => {
    const secret = await start();
    const m = await replay(secret, [step([3, 40000, 600]), step([9, 9, 9], "helper-model")], {
      "helper-model": counts(86181, 5954, 0, 0, 200000),
      "fake-model": counts(50, 52477, 947104, 320156),
    });
    expect(m.usage).toMatchObject({ model: "fake-model", contextWindow: W, inputTokens: 3, cacheReadInputTokens: 40000, cacheCreationInputTokens: 600 });
  });

  it("a helper model that is the only modelUsage entry is not taken for the main model", async () => {
    const secret = await start();
    const m = await replay(secret, [step([3, 40000, 600])], { "helper-model": counts(86181, 5954, 0, 0, 200000) });
    // No window from the helper. The fallback table has no entry for this stand-in's model, so there is no usage at all.
    expect(m).not.toHaveProperty("usage");
  });

  // Spec: Chat.TurnsBeforeFreshStart — no last step: the context is unknown. The window and the model stay; no count is sent.
  it("a turn with no last step sends no context counts (never the summed modelUsage)", async () => {
    const secret = await start();
    const m = await replay(secret, [notification, midResult(CA_FINAL), init], CA_FINAL);
    expect(m.usage.model).toBe("fake-model");
    expect(m.usage.contextWindow).toBe(W);
    expect(m.usage).not.toHaveProperty("inputTokens");
    expect(m.usage).not.toHaveProperty("cacheReadInputTokens");
    expect(m.usage).not.toHaveProperty("cacheCreationInputTokens");
  });

  it("a model id with a [1m] suffix still finds its own key", async () => {
    const secret = await start();
    const m = await replay(secret, [step([3, 40000, 600])], { "fake-model[1m]": counts(50, 1, 2, 3), "helper-model": counts(1, 1, 1, 1, 200000) });
    expect(m.usage).toMatchObject({ contextWindow: W, inputTokens: 3, cacheReadInputTokens: 40000, cacheCreationInputTokens: 600 });
  });
});
