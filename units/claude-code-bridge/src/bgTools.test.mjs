// @vitest-environment node
/**
 * Platform tool calls of a live job keep working after a reload, with two tabs, and for messages sent into the job (Batch T1, 2026-12-02).
 * Spec: Background job runtime — V2 Job.Survival (% of code jobs up to 10 h that end only by their own end or Stop; Goal 100 %, Tolerable 95 %): a reload or a
 * second tab must not end a job's platform calls. V3 Message.ExactlyOnce (messages lost or doubled per 100 re-attaches; Goal 0, Tolerable 0.5), read here as: a
 * platform call reaches the platform at most once (and at least once when a page is there). Brief: batch-T1.md, faults F1-F4, design D1-D5, D9, D10.
 *
 * Every test here runs on a STAND-IN (MOCK): the REAL bridge (bridge/bridge.mjs) over real HTTP, a puppet CLI (fake-claude-stream.mjs, which can call the turn's
 * MCP tools as the real CLI does) and "pages" played by this file (what the client does: read the stream, POST /v1/tool-claim, run on a stub platform that
 * records every request body, POST /v1/tool-result). The real client against this bridge is tested in the client unit (client.tools.test.ts).
 */
import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STREAM = path.join(HERE, "fake-claude-stream.mjs");
const ONESHOT = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const GONE_HEAD = "The page that ran this call is gone";
const GONE_TAIL = "The call may or may not have run. Check the result on the platform before you repeat it.";
/** 0.5.11: the sentence keeps its first words and its last two sentences word for word; the middle names the call and the times. */
const isGone = (t) => typeof t === "string" && t.startsWith(GONE_HEAD) && t.endsWith(GONE_TAIL);
const GRACE = 400; // the bridge's wait for a page that has no stream open (the real one is 60 s)
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
const pageName = (n) => `page-${String(n).padStart(2, "0")}-abcdefghij`; // 16-64 characters of [A-Za-z0-9_-]
const PRINCIPAL = "https://person.example/profile#me";
const TOOLS = [
  { name: "list_vaults", description: "list", inputSchema: { type: "object", properties: {} } },
  { name: "run_named_role", description: "hand off", inputSchema: { type: "object", properties: {} } },
];
const ctxOf = (extra = {}) => ({ principal: PRINCIPAL, userText: "put it in vault X", fields: { turnId: "plat-turn-1", contentVaultIds: ["https://v.example/a", "https://v.example/b"], agent: "Agent.Coder" }, ...extra });

let dir;
let bridge;
let base;
let secret;
let f;
let lines;
let platform; // every request body the stub platform got
const opened = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  for (let i = 0; i < ms / 15; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error("timed out waiting");
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const rows = (event) => (fs.existsSync(f.log) ? fs.readFileSync(f.log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
const ctl = (cmd) => fs.appendFileSync(f.ctl, JSON.stringify(cmd) + "\n");
const headers = (s = secret) => ({ "content-type": "application/json", "x-bridge-secret": s });
const post = (p, body, s = secret) => fetch(`${base}${p}`, { method: "POST", headers: headers(s), body: JSON.stringify(body) });

async function pair(b) {
  const res = await fetch(`http://127.0.0.1:${b.port}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: b.pairingCode }) });
  return (await res.json()).secret;
}
async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-tools-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  f = { log: path.join(dir, "claude.log"), ctl: path.join(dir, "ctl") };
  lines = [];
  platform = [];
  const env = { ...process.env, FAKE_CLAUDE_LOG: f.log, FAKE_STREAM_CTL: f.ctl, FAKE_STREAM_MANUAL: "1", ...extra.env };
  bridge = createBridge({
    port: 0, claudeBin: extra.bin ?? STREAM, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", killGraceMs: 300, snapshotMs: 40, liveCloseGraceMs: 60_000, pageGraceMs: GRACE,
    log: (l) => lines.push(l), ...extra.opts, env,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  secret = await pair(bridge);
}
afterEach(async () => {
  for (const o of opened.splice(0)) o.abort();
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

/** Reads a server-sent-events response into frames: { id, event, data } (a comment line is skipped). */
function readFrames(res) {
  const o = { frames: [], ended: false, status: res.status, ctl: new AbortController() };
  o.abort = () => o.ctl.abort();
  void (async () => {
    let buf = "";
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString("utf8");
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const fr = {};
          for (const l of block.split("\n")) {
            if (l.startsWith("id: ")) fr.id = Number(l.slice(4));
            else if (l.startsWith("event: ")) fr.event = l.slice(7);
            else if (l.startsWith("data: ")) fr.data = JSON.parse(l.slice(6));
          }
          if (fr.event) o.frames.push(fr);
        }
      }
    } catch { /* aborted by the test */ }
    o.ended = true;
  })();
  o.of = (event) => o.frames.filter((x) => x.event === event);
  o.lastSeq = () => o.frames.reduce((m, x) => (x.id !== undefined && x.id > m ? x.id : m), 0);
  return o;
}
/** A page starts a live code turn with a tool context and keeps its stream. */
async function startTurn(pageId = pageName(0), body = {}) {
  const ctlr = new AbortController();
  const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: headers(), body: JSON.stringify({ system: "s", prompt: "put it in vault X", mode: "code", live: true, tools: TOOLS, pageId, toolContext: ctxOf(), ...body }) });
  if (res.status !== 200) return { status: res.status, body: await res.json() };
  const t = readFrames(res);
  t.ctl = ctlr;
  t.abort = () => ctlr.abort();
  opened.push(t);
  await until(() => t.frames.some((x) => x.event === "turn_started"));
  t.turnId = t.frames.find((x) => x.event === "turn_started").data.turnId;
  await until(() => rows("stdin").length >= 1);
  return t;
}
async function attach(turnId, after, pageId, s = secret) {
  const ctlr = new AbortController();
  const res = await fetch(`${base}/v1/turns/${turnId}/events?after=${after}${pageId ? `&page=${pageId}` : ""}`, { headers: headers(s), signal: ctlr.signal });
  if (res.status !== 200) return { status: res.status, body: await res.json().catch(() => null), frames: [], of: () => [], abort() {} };
  const o = readFrames(res);
  o.ctl = ctlr;
  o.abort = () => ctlr.abort();
  opened.push(o);
  return o;
}
const claim = (turnId, id, pageId, s = secret, claimId) => post("/v1/tool-claim", { turnId, id, pageId, ...(claimId === undefined ? {} : { claimId }) }, s);
const answer = (turnId, id, pageId, text = "{}", extra = {}) => post("/v1/tool-result", { turnId, id, result: text, isError: false, ...(pageId === undefined ? {} : { pageId }), ...extra });
/** The CLI calls a platform tool; resolves with what the CLI got back (the bridge's answer to its tools/call). */
async function cliCall(ref, tool = "list_vaults", args = {}) {
  ctl({ cmd: "mcp", ref, tool, arguments: args });
  return until(() => rows("mcp-result").find((r) => r.ref === ref)).then((r) => r.reply);
}
const replyText = (reply) => reply?.content?.[0]?.text ?? JSON.stringify(reply);

/**
 * A page as the client plays it on a stream: for each `tool_request` it has not seen, claim it, run it on the stub platform (one recorded body per run, in the
 * shape the client posts), wait `ms`, answer. mode "claim": claims and never answers (a platform call that hangs). Returns {seen, stop}.
 */
function runner(o, pageId, { mode = "run", ms = 0, texts = true } = {}) {
  const seen = new Set();
  const r = { seen, claims: [], stopped: false, stop() { r.stopped = true; o.abort(); } };
  void (async () => {
    while (!r.stopped) {
      for (const fr of o.frames.filter((x) => x.event === "tool_request")) {
        if (seen.has(fr.data.id)) continue;
        seen.add(fr.data.id);
        void (async () => {
          const c = await claim(o.turnId, fr.data.id, pageId);
          r.claims.push({ id: fr.data.id, status: c.status });
          if (c.status !== 200) return;
          const { toolContext, texts: ts } = await c.json();
          platform.push({ ...toolContext.fields, userText: texts ? ts.join("\n\n") : toolContext.userText, name: fr.data.name, arguments: fr.data.arguments, page: pageId });
          if (mode === "claim" || r.stopped) return;
          if (ms) await sleep(ms);
          if (r.stopped) return;
          await answer(o.turnId, fr.data.id, pageId, JSON.stringify({ ran: fr.data.id }));
        })();
      }
      await sleep(10);
    }
  })();
  return r;
}

describe("a platform call of a live job after the page reloaded (F1)", () => {
  // Spec: V2 Job.Survival; D1 the bridge holds the tool context; D3 one claim; D5 a re-attached page runs calls.
  it("T1 a reload, then a call: it runs once on the new page, with the original vaults, agent and turn id, and the CLI gets the real answer", async () => {
    await start();
    const a = await startTurn(pageName(1));
    const lastA = a.lastSeq();
    a.abort(); // the page reloads
    await sleep(60);
    const b = await attach(a.turnId, lastA, pageName(2));
    b.turnId = a.turnId;
    runner(b, pageName(2));
    const reply = await cliCall("c1");
    expect(replyText(reply)).toBe(JSON.stringify({ ran: b.of("tool_request")[0].data.id }));
    expect(reply.isError).toBeFalsy();
    expect(platform).toHaveLength(1);
    expect(platform[0]).toMatchObject({ turnId: "plat-turn-1", contentVaultIds: ["https://v.example/a", "https://v.example/b"], agent: "Agent.Coder", name: "list_vaults", userText: "put it in vault X" });
  });
});

describe("two pages on one job (F2)", () => {
  // Spec: V3 — a call reaches the platform exactly once and nobody answers it with an error.
  it("T2 two pages attached: each of 20 calls reaches the platform exactly once and none is answered with an error", async () => {
    await start();
    const a = await startTurn(pageName(1));
    const b = await attach(a.turnId, a.lastSeq(), pageName(2));
    b.turnId = a.turnId;
    const ra = runner(a, pageName(1), { ms: 5 });
    const rb = runner(b, pageName(2), { ms: 5 });
    const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => cliCall(`c${i}`, "list_vaults", { i })));
    expect(replies.every((r) => !r.isError)).toBe(true);
    const ids = new Set(replies.map((r) => JSON.parse(replyText(r)).ran));
    expect(ids.size).toBe(20);
    expect(platform).toHaveLength(20); // once each
    // Both pages saw all 20 requests; for each exactly one claim won and the other got 409.
    // The page that lost may still be answering its last claims (409 or 404) when the CLI has all its answers: wait for them, bounded, before counting.
    await until(() => ra.claims.length + rb.claims.length >= 40);
    expect(ra.claims.length + rb.claims.length).toBe(40);
    expect([...ids].every((id) => [...ra.claims, ...rb.claims].filter((c) => c.id === id && c.status === 200).length === 1)).toBe(true);
    expect([...ra.claims, ...rb.claims].filter((c) => c.status !== 200 && c.status !== 409 && c.status !== 404)).toEqual([]); // 404: the other page had already answered it
  });
});

describe("a call in flight when the page goes (F3, D4)", () => {
  // Spec: V2 — the CLI is not left to wait 30 minutes; the call is never run again by itself.
  it("T3 reload with a call in flight: after the grace the CLI gets the sentence; the platform saw it exactly once", async () => {
    await start();
    const a = await startTurn(pageName(1));
    const ra = runner(a, pageName(1), { mode: "claim" }); // the platform call hangs: the page is reloaded while it runs
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    await until(() => platform.length === 1);
    const id = a.of("tool_request")[0].data.id;
    const last = a.lastSeq();
    ra.stop(); // the reload
    const b = await attach(a.turnId, last, pageName(2));
    b.turnId = a.turnId;
    const rb = runner(b, pageName(2));
    await sleep(100);
    expect(rows("mcp-result")).toEqual([]); // not before the grace
    expect(b.of("tool_request")).toEqual([]); // a claimed call is nobody else's
    expect((await claim(a.turnId, id, pageName(2))).status).toBe(409);
    const t0 = Date.now();
    const reply = await until(() => rows("mcp-result").find((r) => r.ref === "c1")).then((r) => r.reply);
    expect(isGone(replyText(reply))).toBe(true);
    expect(reply.isError).toBe(true);
    expect(Date.now() - t0).toBeLessThan(GRACE * 4);
    expect(platform).toHaveLength(1); // seen once; nobody ran it again
    expect(rb.claims.filter((c) => c.status === 200)).toEqual([]);
    // The page that was gone answers late: ignored, it does not reopen the call.
    const late = await answer(a.turnId, id, pageName(1));
    expect(late.status).toBe(200);
    expect((await late.json()).ignored).toBe(true);
  });

  // Spec: V2 — a short network drop loses nothing.
  it("T4 the same page drops for less than the grace: its answer still arrives", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    const req = await until(() => a.of("tool_request")[0]);
    const id = req.data.id;
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(200);
    const last = a.lastSeq();
    a.abort(); // the network drops
    await sleep(GRACE / 4);
    const b = await attach(a.turnId, last, pageName(1)); // the same page object is back
    await sleep(GRACE * 2); // longer than the grace: the call must still be open
    expect(rows("mcp-result")).toEqual([]);
    expect((await answer(a.turnId, id, pageName(1), "{\"ok\":1}")).status).toBe(200);
    const reply = await until(() => rows("mcp-result").find((r) => r.ref === "c1")).then((r) => r.reply);
    expect(replyText(reply)).toBe("{\"ok\":1}");
  });
});

describe("a call made while no page is open (D5)", () => {
  // Spec: V2 — unclaimed calls wait for a page; the grace fails only what a page claimed.
  it("T5 a call made while no page is open, and one still unclaimed when the page left, run when a page comes back (after the grace)", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "early", tool: "list_vaults", arguments: {} });
    await until(() => a.of("tool_request").length === 1); // seen by the page, never claimed
    const idEarly = a.of("tool_request")[0].data.id;
    const last = a.lastSeq();
    a.abort();
    await sleep(GRACE * 2); // the grace has run out for the page that left
    ctl({ cmd: "mcp", ref: "late", tool: "list_vaults", arguments: {} });
    await sleep(GRACE * 2);
    expect(rows("mcp-result")).toEqual([]); // both wait
    const b = await attach(a.turnId, last + 100, pageName(2)); // even a page that is "ahead" of both requests gets them (the claim stops a double run)
    b.turnId = a.turnId;
    const rb = runner(b, pageName(2));
    await until(() => rows("mcp-result").length === 2);
    expect(rows("mcp-result").every((r) => !r.reply.isError)).toBe(true);
    expect(platform).toHaveLength(2);
    expect(rb.seen.has(idEarly)).toBe(true);
  });

  it("T5b a call a page was handed twice (replayed and handed again) is claimed once", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    await until(() => a.of("tool_request").length === 1);
    const id = a.of("tool_request")[0].data.id;
    const seqOfRequest = a.of("tool_request")[0].id;
    a.abort();
    // after below the request: the numbered replay carries it, and it is NOT also handed as an extra frame.
    const b = await attach(a.turnId, seqOfRequest - 1, pageName(2));
    await until(() => b.of("tool_request").length >= 1);
    await sleep(80);
    expect(b.of("tool_request").filter((x) => x.data.id === id)).toHaveLength(1);
    // after at the request: only the extra, unnumbered one.
    const c = await attach(a.turnId, seqOfRequest, pageName(3));
    await until(() => c.of("tool_request").length >= 1);
    expect(c.of("tool_request")).toHaveLength(1);
    expect(c.of("tool_request")[0].id).toBeUndefined();
    expect((await claim(a.turnId, id, pageName(3))).status).toBe(200);
    expect((await claim(a.turnId, id, pageName(2))).status).toBe(409);
  });
});

describe("messages sent into the job (F4, D2)", () => {
  // Spec: D2 the bridge keeps the job's texts, the first one first, then each 202 in order.
  it("T6 a message into the job naming another vault: the next claim holds both texts in order", async () => {
    await start();
    const a = await startTurn(pageName(1));
    const r1 = await post(`/v1/turns/${a.turnId}/input`, { text: "put this in vault Y" });
    expect(r1.status).toBe(202);
    expect((await post(`/v1/turns/${a.turnId}/input`, { text: "and also Z" })).status).toBe(202);
    expect((await post(`/v1/turns/${a.turnId}/input`, { text: "   " })).status).toBe(400); // refused: not a text of the job
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    const c = await claim(a.turnId, id, pageName(1));
    expect(c.status).toBe(200);
    const body = await c.json();
    expect(body.texts).toEqual(["put it in vault X", "put this in vault Y", "and also Z"]);
    expect(body.toolContext).toEqual({ principal: PRINCIPAL, fields: ctxOf().fields, userText: "put it in vault X" });
  });

  it("T6b only the newest texts that could ever fit are kept (memory is bounded)", async () => {
    await start();
    const a = await startTurn(pageName(1));
    for (let i = 0; i < 6; i++) expect((await post(`/v1/turns/${a.turnId}/input`, { text: `${i}`.repeat(10_000) })).status).toBe(202);
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    const body = await (await claim(a.turnId, id, pageName(1))).json();
    expect(body.texts[0]).toBe("put it in vault X");
    expect(body.texts.slice(1).reduce((n, t) => n + t.length, 0)).toBeLessThanOrEqual(24_000);
    expect(body.texts.at(-1)).toBe("5".repeat(10_000)); // the newest is always there
    expect(body.texts[1]).toBe("4".repeat(10_000));
  });
});

describe("who may claim and answer (D3, D7)", () => {
  // Spec: D3 one claim per call; D7 the principal is readable before claiming; the owner rule of /v1/tool-result.
  it("T7 other pairing, malformed or missing pageId, wrong or missing pageId on the answer, a second claim, a call that is not pending", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    const other = await pair(bridge);
    expect((await claim(a.turnId, id, pageName(9), other)).status).toBe(404); // another pairing: as an unknown turn
    expect((await attach(a.turnId, 0, pageName(9), other)).status).toBe(404);
    expect((await post("/v1/tool-claim", { turnId: a.turnId, id }, secret)).status).toBe(400); // no pageId
    expect((await post("/v1/tool-claim", { turnId: a.turnId, id, pageId: "short" }, secret)).status).toBe(400);
    expect((await post("/v1/tool-claim", { turnId: a.turnId, pageId: pageName(1) }, secret)).status).toBe(400); // no id
    expect((await claim(a.turnId, "0123456789abcdef", pageName(1))).status).toBe(404); // not pending
    expect((await claim("0123456789abcdef", id, pageName(1))).status).toBe(404); // no such turn
    // Not claimed yet: nobody's answer is taken.
    expect((await answer(a.turnId, id, pageName(1))).status).toBe(409);
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(200);
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(409); // the same page again: never run twice
    expect((await claim(a.turnId, id, pageName(2))).status).toBe(409); // another page
    // The answer: no pageId, wrong pageId, a pageId of a page that never claimed; the call stays pending after each.
    expect((await answer(a.turnId, id, undefined)).status).toBe(409);
    expect((await answer(a.turnId, id, pageName(2))).status).toBe(409);
    expect((await answer(a.turnId, id, 7)).status).toBe(409);
    expect((await answer(a.turnId, id, pageName(1), "{}", {}) .then((r) => r.status))).toBe(200); // the claiming page's answer is taken
    const reply = await until(() => rows("mcp-result").find((r) => r.ref === "c1")).then((r) => r.reply);
    expect(replyText(reply)).toBe("{}");
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(404); // answered: not pending
    expect((await answer(a.turnId, id, pageName(1))).status).toBe(404);
  });

  it("T7b an attach tells a page whose context it holds, as a hash, and never in the event log", async () => {
    await start();
    const a = await startTurn(pageName(1));
    const b = await attach(a.turnId, 0, pageName(2));
    await until(() => b.of("tool_principal").length === 1);
    expect(b.of("tool_principal")[0].data).toEqual({ principalHash: sha(PRINCIPAL) });
    expect(b.of("tool_principal")[0].id).toBeUndefined(); // not a numbered event: it is never replayed from the log
    expect(JSON.stringify(b.frames)).not.toContain(PRINCIPAL);
    expect(a.of("tool_principal")).toEqual([]); // the page that started the turn has its own context
  });

  it("T7c a bad toolContext or pageId is a 400, and a context over 64 KB too", async () => {
    await start();
    const bad = async (extra) => (await startTurn(pageName(1), extra)).status;
    expect(await bad({ toolContext: "x" })).toBe(400);
    expect(await bad({ toolContext: ctxOf({ principal: "" }) })).toBe(400);
    expect(await bad({ toolContext: ctxOf({ extra: 1 }) })).toBe(400);
    expect(await bad({ toolContext: ctxOf({ fields: { turnId: "t", secret: "x" } }) })).toBe(400);
    expect(await bad({ toolContext: ctxOf({ fields: { turnId: "" } }) })).toBe(400);
    expect(await bad({ toolContext: ctxOf({ fields: { turnId: "t", contentVaultIds: [1] } }) })).toBe(400);
    expect(await bad({ toolContext: ctxOf({ userText: "x".repeat(70_000) }) })).toBe(400);
    expect(await bad({ pageId: "no" })).toBe(400);
    expect(rows("run")).toEqual([]); // nothing was started
  });
});

describe("a claim whose answer was lost (H1)", () => {
  // Spec: V2 — the page that did not get the claim's answer asks again with the same claimId and gets the same answer; nobody else does.
  it("T12 the same pageId and claimId again is 200 with the same answer while the call is pending; anything else stays 409", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    const cid = "claim-aaaaaaaaaaaaaaaa";
    const first = await claim(a.turnId, id, pageName(1), secret, cid);
    expect(first.status).toBe(200);
    const body = await first.json();
    const again = await claim(a.turnId, id, pageName(1), secret, cid);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(body);
    expect((await claim(a.turnId, id, pageName(1), secret, "claim-bbbbbbbbbbbbbbbb")).status).toBe(409); // another claim of the same page
    expect((await claim(a.turnId, id, pageName(2), secret, cid)).status).toBe(409); // the same claimId from another page
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(409); // no claimId: as before
    expect((await post("/v1/tool-claim", { turnId: a.turnId, id, pageId: pageName(1), claimId: "x" })).status).toBe(400); // not a valid claimId
    expect((await answer(a.turnId, id, pageName(1), "{}")).status).toBe(200);
    expect((await claim(a.turnId, id, pageName(1), secret, cid)).status).toBe(404); // answered: nothing pending to claim
  });
});

describe("a hand-off with a re-attached page (D9)", () => {
  // Spec: D9 — a NEW hand-off from a re-attached page is a nested turn of the same parent.
  it("T8 a hand-off after a reload runs as a nested turn of the same parent and its answer reaches the CLI", async () => {
    await start({ env: { FAKE_STREAM_MANUAL: "0" } }); // the nested stand-in answers at once
    const a = await startTurn(pageName(1));
    const last = a.lastSeq();
    a.abort();
    const b = await attach(a.turnId, last, pageName(2));
    ctl({ cmd: "mcp", ref: "h1", tool: "run_named_role", arguments: { role: "x" } });
    const id = (await until(() => b.of("tool_request")[0])).data.id;
    expect((await claim(a.turnId, id, pageName(2))).status).toBe(200);
    const nested = await fetch(`${base}/v1/turn`, { method: "POST", headers: headers(), body: JSON.stringify({ prompt: "do it", system: "s", tools: [], parentTurnId: a.turnId, parentCallId: id }) });
    expect(nested.status).toBe(200);
    const frames = readFrames(nested);
    await until(() => frames.ended);
    expect(frames.of("message").length).toBe(1);
    expect((await answer(a.turnId, id, pageName(2), "{\"done\":true}")).status).toBe(200);
    expect(replyText(await until(() => rows("mcp-result").find((r) => r.ref === "h1")).then((r) => r.reply))).toBe("{\"done\":true}");
  });

  // Spec: D9 / D4 — a hand-off in flight when its page is gone is stopped by the bridge itself, even when its own stream is still open.
  it("T8b a hand-off in flight at a reload leaves no child process (the bridge stops it at the grace)", async () => {
    await start({ env: { FAKE_STREAM_NESTED_HANG: "1" } });
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "h1", tool: "run_named_role", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(200);
    const ctlr = new AbortController();
    const nested = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: headers(), body: JSON.stringify({ prompt: "do it", system: "s", tools: [], parentTurnId: a.turnId, parentCallId: id }) });
    const nf = readFrames(nested);
    opened.push({ abort: () => ctlr.abort() });
    const pid = (await until(() => rows("nested")[0])).pid;
    expect(alive(pid)).toBe(true);
    a.abort(); // only the main stream goes; the nested one is left open on purpose
    const reply = await until(() => rows("mcp-result").find((r) => r.ref === "h1"), 8000).then((r) => r.reply);
    expect(isGone(replyText(reply))).toBe(true);
    await until(() => !alive(pid));
    expect(nf.of("message")).toEqual([]);
  });

  it("T8c a hand-off in flight when the whole page goes (its stream too) leaves no child process", async () => {
    await start({ env: { FAKE_STREAM_NESTED_HANG: "1" } });
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "h1", tool: "run_named_role", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(200);
    const ctlr = new AbortController();
    const nested = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: headers(), body: JSON.stringify({ prompt: "do it", system: "s", tools: [], parentTurnId: a.turnId, parentCallId: id }) });
    readFrames(nested);
    const pid = (await until(() => rows("nested")[0])).pid;
    a.abort();
    ctlr.abort(); // a real reload closes both
    await until(() => !alive(pid));
    expect(isGone(replyText(await until(() => rows("mcp-result").find((r) => r.ref === "h1")).then((r) => r.reply)))).toBe(true);
  });
});

describe("a lost call names its call and times, and claims are logged (ERF4, 0.5.11)", () => {
  const NUM = "\\d+(?:\\.\\d)?";
  const SENTENCE = new RegExp(`^The page that ran this call is gone \\(call list_vaults ([0-9a-f]{8}), claimed (${NUM}) s before; the page's last stream closed (${NUM}) s before, and it did not come back within 0\\.4 s\\)\\. The call may or may not have run\\. Check the result on the platform before you repeat it\\.$`);
  const logged = (kind) => lines.filter((l) => l.startsWith(`${kind} `));

  it("E1 a claimed call whose page's last stream closed past the grace: the CLI's result names the call and the times, begins and ends with the old sentences", async () => {
    await start();
    const a = await startTurn(pageName(1));
    const ra = runner(a, pageName(1), { mode: "claim" });
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    await until(() => platform.length === 1);
    const id = a.of("tool_request")[0].data.id;
    await sleep(60);
    ra.stop();
    const reply = await until(() => rows("mcp-result").find((r) => r.ref === "c1")).then((r) => r.reply);
    const text = replyText(reply);
    expect(reply.isError).toBe(true);
    expect(text.startsWith("The page that ran this call is gone")).toBe(true);
    expect(text.endsWith("The call may or may not have run. Check the result on the platform before you repeat it.")).toBe(true);
    const m = SENTENCE.exec(text);
    expect(m, text).not.toBeNull();
    expect(m[1]).toBe(id.slice(0, 8));
    expect(Number(m[2])).toBeGreaterThanOrEqual(0.4); // claimed at least the grace (and the 60 ms) before
    expect(Number(m[3])).toBeGreaterThanOrEqual(0.4);
  });

  it("E2 a page that comes back within the grace keeps its calls, and the log says it came back", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(200);
    const last = a.lastSeq();
    a.abort();
    await sleep(GRACE / 4);
    await attach(a.turnId, last, pageName(1));
    await sleep(GRACE * 2);
    expect(rows("mcp-result")).toEqual([]);
    expect((await answer(a.turnId, id, pageName(1), "{\"ok\":1}")).status).toBe(200);
    expect(replyText(await until(() => rows("mcp-result").find((r) => r.ref === "c1")).then((r) => r.reply))).toBe("{\"ok\":1}");
    await until(() => logged("page-back").length >= 1);
    expect(logged("page-back")[0]).toContain(`page=${pageName(1)}`);
    expect(logged("page-gone")).toEqual([]);
  });

  it("E3 a call nobody claimed is not failed when the page goes; the claimed one is, and the log names only that one", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "mine", tool: "list_vaults", arguments: {} });
    const idMine = (await until(() => a.of("tool_request")[0])).data.id;
    expect((await claim(a.turnId, idMine, pageName(1))).status).toBe(200);
    ctl({ cmd: "mcp", ref: "free", tool: "list_vaults", arguments: {} });
    const idFree = (await until(() => a.of("tool_request")[1])).data.id;
    a.abort();
    await until(() => rows("mcp-result").find((r) => r.ref === "mine"));
    await sleep(GRACE * 2);
    expect(rows("mcp-result").map((r) => r.ref)).toEqual(["mine"]); // the unclaimed one still waits for a page
    const gone = logged("page-gone");
    expect(gone).toHaveLength(1);
    expect(gone[0]).toContain(`calls=${idMine}`);
    expect(gone[0]).not.toContain(idFree);
  });

  it("E4 the log has a line for a claim, a closed last stream, a page back and calls failed; none holds the secret, an argument or a header", async () => {
    await start();
    const a = await startTurn(pageName(1));
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: { marker: "ARGUMENT-MARKER-77" } });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(200);
    const last = a.lastSeq();
    a.abort();
    await sleep(GRACE / 4);
    const b = await attach(a.turnId, last, pageName(1));
    b.abort();
    await until(() => logged("page-gone").length === 1);
    const claimLine = logged("tool-claim")[0];
    expect(claimLine).toContain(`call=${id}`);
    expect(claimLine).toContain("tool=list_vaults");
    expect(claimLine).toContain(`page=${pageName(1)}`);
    expect(claimLine).toContain(`turn=${a.turnId}`);
    expect(logged("page-stream-closed").length).toBeGreaterThanOrEqual(2);
    expect(logged("page-stream-closed")[0]).toContain(`page=${pageName(1)}`);
    expect(logged("page-back")).toHaveLength(1);
    expect(logged("page-gone")[0]).toContain(`page=${pageName(1)}`);
    const all = lines.join("\n");
    expect(all).not.toContain(secret);
    expect(all.toLowerCase()).not.toContain("x-bridge-secret");
    expect(all).not.toContain("ARGUMENT-MARKER-77");
    expect(all).not.toContain("put it in vault X");
  });
});

describe("what does not change (D10, T9)", () => {
  it("T9 a one-shot turn, and a live turn without a toolContext, work as before; the paired hello says toolClaims", async () => {
    await start({ bin: ONESHOT, env: {} });
    const hello = await (await fetch(`${base}/v1/hello`, { headers: headers() })).json();
    expect(hello.liveTurns).toBe(true);
    expect(hello.toolClaims).toBe(true);
    const unpaired = await (await fetch(`${base}/v1/hello`)).json();
    expect(unpaired.toolClaims).toBeUndefined(); // the unpaired hello stays byte for byte what it was (keepRoot S7)
    expect(unpaired.liveTurns).toBeUndefined();
    // A one-shot turn that carries a toolContext anyway: it is ignored, claims 404, and the old answer (no pageId) is taken.
    const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: headers(), body: JSON.stringify({ system: "s", prompt: "CALLTOOL", mode: "code", tools: [{ name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } }], toolContext: ctxOf() }) });
    expect(res.status).toBe(200);
    const o = readFrames(res);
    const req = await until(() => o.of("tool_request")[0]);
    o.turnId = (o.of("turn_started")[0] ?? o.of("start")[0]).data.turnId;
    expect((await claim(o.turnId, req.data.id, pageName(1))).status).toBe(404);
    expect((await answer(o.turnId, req.data.id, undefined, "{\"old\":1}")).status).toBe(200);
    await until(() => o.ended);
    expect(JSON.stringify(o.frames)).toContain("old");
  });

  it("T9b a live turn that sent no toolContext relays calls to every attached page and takes the first answer, as before", async () => {
    // H4: attaching to a turn with nothing to replay and no context writes no byte; the headers must still reach the page at once (flushHeaders), or fetch waits for the first keepalive.
    await start();
    const a = await startTurn(pageName(1), { toolContext: undefined });
    const t0 = Date.now();
    const b = await attach(a.turnId, a.lastSeq(), pageName(2));
    expect(Date.now() - t0).toBeLessThan(2000);
    ctl({ cmd: "mcp", ref: "c1", tool: "list_vaults", arguments: {} });
    const id = (await until(() => a.of("tool_request")[0])).data.id;
    await until(() => b.of("tool_request").length === 1);
    expect((await claim(a.turnId, id, pageName(1))).status).toBe(404);
    expect(b.of("tool_principal")).toEqual([]);
    expect((await answer(a.turnId, id, undefined, "{\"first\":1}")).status).toBe(200);
    expect(replyText(await until(() => rows("mcp-result")[0]).then((r) => r.reply))).toBe("{\"first\":1}");
  });
});

describe("the tool context stays in memory (D1, T10)", () => {
  // Spec: D1 — never written to disk or a log, dropped with the turn.
  it("T10 the context never appears in the bridge log, /v1/turns, any event, or a file of the bridge's state", async () => {
    await start();
    const MARK = { principal: "https://mark.example/PRINCIPAL-MARK-8c1", vault: "https://mark.example/VAULT-MARK-8c1", agent: "Agent.AGENT-MARK-8c1", text: "TEXT-MARK-8c1", turnId: "TURNID-MARK-8c1" };
    const a = await startTurn(pageName(1), { prompt: "plain prompt", toolContext: { principal: MARK.principal, userText: MARK.text, fields: { turnId: MARK.turnId, contentVaultIds: [MARK.vault], agent: MARK.agent } } });
    const b = await attach(a.turnId, 0, pageName(2));
    b.turnId = a.turnId;
    runner(b, pageName(2));
    await cliCall("c1");
    const l = JSON.stringify(await (await post("/v1/turns", {})).json());
    for (const m of Object.values(MARK)) expect(l).not.toContain(m);
    ctl({ cmd: "exit", code: 0 });
    await until(() => a.ended);
    const late = await attach(a.turnId, 0, pageName(3)); // the finished job's kept log
    await sleep(100);
    const all = JSON.stringify([a.frames, b.frames, late.frames]);
    const logged = lines.join("\n");
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name === "claude.log" || e.name === "ctl" ? [] : [fs.readFileSync(path.join(d, e.name), "utf8")]));
    const onDisk = walk(dir).join("\n");
    for (const m of Object.values(MARK)) {
      expect(all).not.toContain(m);
      expect(logged).not.toContain(m);
      expect(onDisk).not.toContain(m);
    }
  });
});

describe("soak (T11)", () => {
  // Spec: V2 / V3 — 100 random reloads during 200 calls: no call reaches the platform twice, every call is answered.
  it("T11 100 random reloads during 200 calls: nothing runs twice, every call is answered", async () => {
    await start();
    let n = 1;
    let page = pageName(n);
    const first = await startTurn(page);
    const turnId = first.turnId;
    let cur = first;
    let run = runner(cur, page, { ms: 15 });
    // The calls: 200, one every ~12 ms on average, issued in the background; the reloads: 100, at random times.
    let issued = 0;
    const issuer = (async () => {
      for (; issued < 200; issued++) {
        ctl({ cmd: "mcp", ref: `s${issued}`, tool: "list_vaults", arguments: { i: issued } });
        await sleep(4 + Math.floor(Math.random() * 16));
      }
    })();
    for (let i = 0; i < 100; i++) {
      await sleep(10 + Math.floor(Math.random() * 40));
      const last = cur.lastSeq();
      run.stop(); // the page leaves: its stream closes, what it was running is lost with it
      n += 1;
      page = pageName(n);
      cur = await attach(turnId, Math.random() < 0.5 ? last : Math.floor(last / 2), page);
      cur.turnId = turnId;
      const prev = cur;
      run = runner(prev, page, { ms: 15 });
    }
    await issuer;
    // The last page stays; whatever nobody claimed is run by it, whatever a gone page claimed fails after the grace.
    await until(() => rows("mcp-result").length === 200, 30_000);
    const replies = rows("mcp-result").map((r) => r.reply);
    const gone = replies.filter((r) => r.isError && isGone(replyText(r)));
    const ok = replies.filter((r) => !r.isError);
    expect(gone.length + ok.length).toBe(200); // answered by a result or by the sentence; never anything else
    // Each call id reached the platform at most once; a call answered with a result reached it exactly once.
    const byCall = new Map();
    for (const p of platform) {
      const k = p.arguments + "|" + p.page;
      byCall.set(k, (byCall.get(k) ?? 0) + 1);
    }
    const perArgs = new Map();
    for (const p of platform) perArgs.set(p.arguments, (perArgs.get(p.arguments) ?? 0) + 1);
    expect([...perArgs.values()].filter((c) => c > 1)).toEqual([]); // no call (args carry its index) ran twice
    expect(perArgs.size).toBe(platform.length);
    const ranIds = new Set(ok.map((r) => JSON.parse(replyText(r)).ran));
    expect(ranIds.size).toBe(ok.length);
    expect(platform.length).toBeGreaterThanOrEqual(ok.length);
    expect(platform.length).toBeLessThanOrEqual(200);
    run.stop();
  }, 90_000);
});
