// @vitest-environment node
// 0.5.12: run_apple_app on the bridge itself, with the stand-in `claude` (it calls the bridge's MCP tools like the real CLI) and a throwaway home.
//   MOCK/REAL mix: the bridge is the real built bridge; no Xcode project here is real, so a call that passes the grant stops at the schemes list.
//   W1 offered where render_pdf is (a sandboxed code turn in a project, on a Mac), not to an each-write turn.
//   W2 the first call waits for the person and makes ONE card (a tool grant); only the app's approval (nonce + hash) grants; a second call is then let through;
//      removing the grant stops the next call; a planted grant file grants nothing.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, validApproval, writeBlock, writableAreas, protectedPlaces } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
let dir, home, stateDir, ws, logFile;
const bridges = [];
function world() {
  if (dir) return;
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(HERE, "..", ".tmp-ar-"))); // NOT under the temp folder (that is writable)
  home = path.join(dir, "home");
  stateDir = path.join(home, ".gilb-claude-code-bridge");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
  ws = path.join(home, "MyCode");
  fs.mkdirSync(path.join(ws, "p1"), { recursive: true });
  ws = fs.realpathSync.native(ws);
  logFile = path.join(dir, "claude.log");
}
async function start({ full = true, opts = {} } = {}) {
  world();
  const b = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home, workspace: ws, stateDir, codePlatform: "darwin", codeEnvExtraPrefixes: ["FAKE_"], ...(full ? { fullAccess: true } : {}), env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, sandboxWritableAreas: [], ...opts });
  bridges.push(b);
  await b.start();
  const base = `http://127.0.0.1:${b.port}`;
  const secret = (await (await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: b.pairingCode }) })).json()).secret;
  return { bridge: b, base, secret };
}
afterEach(async () => {
  for (const b of bridges.splice(0)) await b.close();
  if (dir) await removeTestDir(dir);
  dir = undefined;
});
const rows = (event) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
/** One turn, read to its end; every question the page gets is answered with `answer` (null = never answered). */
async function turn(b, extra = {}, answer = false) {
  const res = await fetch(`${b.base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": b.secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", mode: "code", project: "p1", ...extra }) });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let turnId = "";
  const questions = [];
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
      if (e === "start") turnId = parsed.turnId;
      if (e === "approval_request") {
        questions.push(parsed);
        if (answer !== null) await fetch(`${b.base}/v1/approval`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": b.secret }, body: JSON.stringify({ turnId, id: parsed.id, allow: answer }) });
      }
    }
  }
  return { questions };
}
const ASK = (...asks) => ({ prompt: `ASKJSON:${JSON.stringify(asks)}` });
const F = (tool_name, input) => ({ tool_name, input });
const decisions = () => rows("askjson").map((r) => r.decision);

const REQ = (...calls) => ({ prompt: `REQACT:${JSON.stringify(calls)}` });
const text = (r) => r.reply?.content?.[0]?.text ?? JSON.stringify(r.reply);
const post = (b, route, body) => fetch(`${b.base}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": b.secret }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
const proj = () => { world(); const p = path.join(ws, "p1", "App.xcodeproj"); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, "project.pbxproj"), "// not a real project"); };

describe("run_apple_app on the bridge", () => {
  it("W1 is offered to a sandboxed code turn in a project (darwin), not to an each-write turn", async () => {
    const b = await start();
    await turn(b, REQ());
    const t = rows("reqactTools").at(-1).tools.find((x) => x.name === "run_apple_app");
    expect(t).toBeTruthy();
    expect(t.inputSchema.required).toEqual(["path"]);
    expect(t.inputSchema.additionalProperties).toBe(false);
    expect(t.description).toMatch(/^Build this project's Xcode project/);
    fs.rmSync(logFile);
    await turn(b, { ...REQ(), approval: "each-write" });
    expect(rows("reqactTools").at(-1).tools.map((x) => x.name)).not.toContain("run_apple_app");
  });
  it("W2 waits, one card, approval grants, the next call is let through, removal stops it again", async () => {
    proj();
    const b = await start();
    const call = { tool: "run_apple_app", arguments: { path: "App.xcodeproj" } };
    await turn(b, REQ(call, call));
    let got = rows("reqact");
    expect(got[0].reply.isError).toBeFalsy();
    expect(text(got[0])).toMatch(/^Waiting for the person\./);
    expect(text(got[1])).toMatch(/^Waiting for the person\./); // the same request again is merged: still ONE card
    const q = await post(b, "/v1/settings/requests", { project: "p1" });
    expect(q.json.requests).toHaveLength(1);
    const [r] = q.json.requests;
    expect(r).toMatchObject({ setting: "tool.apple-run", value: true, kind: "tool", cardText: "Let this project build and run Apple apps on your Mac; the app and its build scripts run with your rights" });
    expect((await post(b, "/v1/settings/grant", { requestId: r.requestId, nonce: "bad", hash: r.hash })).status).toBe(403);
    const g = await post(b, "/v1/settings/grant", { requestId: r.requestId, nonce: r.nonce, hash: r.hash });
    expect(g.status).toBe(200);
    fs.rmSync(logFile);
    await turn(b, REQ(call));
    got = rows("reqact");
    expect(text(got[0])).not.toMatch(/Waiting for the person/); // let through: it now stops at the (fake) project's scheme list
    expect(got[0].reply.isError).toBe(true);
    const list = await post(b, "/v1/settings/grants", { project: "p1" });
    expect(list.json.grants.map((x) => x.normalized.setting)).toEqual(["tool.apple-run"]);
    expect((await post(b, "/v1/settings/revoke", { grantId: list.json.grants[0].id })).status).toBe(200);
    fs.rmSync(logFile);
    await turn(b, REQ(call));
    expect(text(rows("reqact")[0])).toMatch(/^Waiting for the person\./);
  }, 120_000);
  it("W2 a planted grant file grants nothing", async () => {
    proj();
    const b = await start();
    const call = { tool: "run_apple_app", arguments: { path: "App.xcodeproj" } };
    await b.bridge.close();
    bridges.pop();
    const d = path.join(stateDir, "projects", "p1");
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "granted-settings.json"), JSON.stringify({ version: 1, grants: [{ id: "a".repeat(24), projectId: "p1", folderId: "1:1", normalized: { setting: "tool.apple-run", value: true }, hash: "0".repeat(64), mac: "0".repeat(64), grantedAt: new Date().toISOString(), grantedBy: "x", bridgeVersion: "0.5.12", scope: "project-until-removed" }] }));
    const b2 = await start();
    await turn(b2, REQ(call));
    expect(text(rows("reqact")[0])).toMatch(/^Waiting for the person\./);
  }, 120_000);
});
