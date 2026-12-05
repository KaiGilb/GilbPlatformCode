// @vitest-environment node
// Bridge 0.5.8: a plan (pane, non-code) turn may use the web as a code turn does: WebSearch runs freely; every WebFetch is asked, once or for the rest of the turn; nothing else.
// Hermetic: the stand-in `claude` (fake-claude.mjs) asks bridge_approve the way Claude Code does.

import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, WEB_TOOLS, WEB_SENTENCE, BRIDGE_BUILD } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const APP2 = "http://localhost:5198";
const originOf = new Map(); // secret -> the origin it was paired from

let dir;
let bridge;
let base;
let logFile;

async function start({ fullAccess = false, bridgeOpts = {} } = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-planweb-")));
  logFile = path.join(dir, "claude.log");
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  bridge = createBridge({
    port: 0, claudeBin: FAKE, allowedOrigins: [APP, APP2], workDir: path.join(dir, "work"), home: dir,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", workspace: ws,
    ...(fullAccess ? { fullAccess: true } : {}),
    env: { ...process.env, FAKE_CLAUDE_LOG: logFile },
    ...bridgeOpts,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  return pair(APP);
}
async function pair(origin) {
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ code: bridge.pairingCode }) });
  const secret = (await res.json()).secret;
  originOf.set(secret, origin);
  return secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
});

const rows = (event) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
const ASK = (...asks) => `ASKJSON:${JSON.stringify(asks)}`;
const fetchOf = (url) => ({ tool_name: "WebFetch", input: { url } });
const search = { tool_name: "WebSearch", input: { query: "vite getting started" } };
const answerPost = (secret, body) => fetch(`${base}/v1/approval`, { method: "POST", headers: { "content-type": "application/json", origin: originOf.get(secret), "x-bridge-secret": secret }, body: JSON.stringify(body) });

/** Plays the page: `answer(request, n)` returns the body to post (without turnId and id) for the n-th approval_request. */
async function turn(secret, body, answer = () => A({ allow: true })) {
  const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", origin: originOf.get(secret), "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", ...body }) });
  const events = [];
  const answers = [];
  let turnId = "";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const blk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const e = /event: (.*)/.exec(blk)?.[1];
      const d = /data: (.*)/.exec(blk)?.[1];
      if (!e) continue;
      const parsed = JSON.parse(d);
      events.push([e, parsed]);
      if (e === "start") turnId = parsed.turnId;
      if (e === "approval_request") {
        const given = answer(parsed, n++);
        for (const b of Array.isArray(given) ? given : [given]) {
          const r = await answerPost(b.secret ?? secret, { turnId, id: parsed.id, ...b.body });
          answers.push({ status: r.status, json: await r.json().catch(() => null) });
        }
      }
    }
  }
  const of = (name) => events.filter((x) => x[0] === name).map((x) => x[1]);
  return { events, requests: of("approval_request"), done: of("approval_done"), answers, turnId };
}
/** One answer body for the helper. */
const A = (body, secret) => ({ body, ...(secret ? { secret } : {}) });
const decisions = () => rows("askjson").map((r) => [r.tool, r.decision.behavior, r.decision.message]);


const planTurn = (secret, body, answer) => turn(secret, { prompt: "hello", ...body }, answer);

describe("plan turn web (0.5.8)", () => {
  it("the CLI gets WebSearch and WebFetch and no other built-in tool, and asks through the bridge's approval tool", async () => {
    const secret = await start();
    await planTurn(secret, {});
    const run = rows("run")[0];
    const after = (f) => run.argv[run.argv.indexOf(f) + 1];
    expect(after("--tools").split(",").sort()).toEqual(["WebFetch", "WebSearch"]);
    expect(after("--tools")).not.toMatch(/Bash|Read|Edit|Write|Glob|Grep|NotebookEdit|Agent|Task/);
    expect(after("--allowedTools")).toBe("mcp__gilb");
    expect(after("--permission-prompt-tool")).toBe("mcp__gilb__bridge_approve");
    expect(run.argv).toContain("--restricted");
  });

  it("WebSearch is not asked", async () => {
    const secret = await start();
    const r = await planTurn(secret, { prompt: ASK(search) });
    expect(r.requests).toEqual([]);
    expect(decisions()).toEqual([["WebSearch", "allow", undefined]]);
  });

  it("WebFetch is asked each time (scopes once and turn); a once answer does not carry over", async () => {
    const secret = await start();
    const r = await planTurn(secret, { prompt: ASK(fetchOf("https://a.example/1"), fetchOf("https://b.example/2")) }, () => A({ allow: true, scope: "once" }));
    expect(r.requests).toHaveLength(2);
    expect(r.requests[0]).toMatchObject({ tool: "WebFetch", summary: "https://a.example/1", notice: "Host: a.example", scopes: ["once", "turn"] });
    expect(decisions().map((d) => d[1])).toEqual(["allow", "allow"]);
  });

  it("a 'for the rest of the turn' answer allows the next WebFetch without asking", async () => {
    const secret = await start();
    const r = await planTurn(secret, { prompt: ASK(fetchOf("https://a.example/1"), fetchOf("https://b.example/2")) }, () => A({ allow: true, scope: "turn" }));
    expect(r.requests).toHaveLength(1);
    expect(r.done.map((d) => d.scope)).toEqual(["turn"]);
    expect(decisions().map((d) => d[1])).toEqual(["allow", "allow"]);
  });

  it("a declined WebFetch is refused", async () => {
    const secret = await start();
    const r = await planTurn(secret, { prompt: ASK(fetchOf("https://a.example/1")) }, () => A({ allow: false }));
    expect(r.requests).toHaveLength(1);
    expect(decisions().map((d) => d[1])).toEqual(["deny"]);
  });

  it("any other tool a plan turn is asked about is refused without asking the person (no shell, no files)", async () => {
    const secret = await start();
    const r = await planTurn(secret, { prompt: ASK({ tool_name: "Bash", input: { command: "ls" } }, { tool_name: "Write", input: { file_path: "/x", content: "y" } }, { tool_name: "Edit", input: { file_path: "/x" } }) });
    expect(r.requests).toEqual([]);
    expect(decisions().map((d) => d[1])).toEqual(["deny", "deny", "deny"]);
  });
});
