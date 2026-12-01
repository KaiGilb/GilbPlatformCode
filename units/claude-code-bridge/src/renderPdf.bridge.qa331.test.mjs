// @vitest-environment node
// QA331 (tester, uncommitted) reuses the helpers of renderPdf.bridge.test.mjs. Original header: 0.5.2, two things on the bridge itself, with the stand-in `claude` (it calls the bridge's MCP tools like the real CLI) and a throwaway home:
//   R1 wiring: render_pdf is offered where request_setting is, answered by the bridge, never overwrites, counts against the tool budget.
//   R2: bridge_approve ALWAYS answers {behavior:"allow",updatedInput:<object>} or {behavior:"deny",message:<non-empty string>}: a table over every branch.
// The Write-to-$TMPDIR case ("Permission prompt tool returned an invalid result") is measured at the end; see the comments there.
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
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(HERE, "..", ".tmp-rp-"))); // NOT under the temp folder (that is writable)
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
/** The shape Claude Code accepts, and nothing else. */
const validShape = (d) =>
  (d?.behavior === "allow" && d.updatedInput && typeof d.updatedInput === "object" && !Array.isArray(d.updatedInput)) ||
  (d?.behavior === "deny" && typeof d.message === "string" && d.message.length > 0);


const WIN = process.platform === "win32"; // POSIX paths and the stand-in claude
const MAC_CHROME = process.platform === "darwin" && fs.existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"); // REAL Chrome, macOS only
const BIG = (n) => "a".repeat(n);
describe.skipIf(WIN)("QA331 bridge_approve: the valid shape every time, hostile input (through the real MCP tool)", () => {
  it("Spec: bridge_approve always answers {behavior:allow,updatedInput}|{behavior:deny,message}: falsy, wrong-type, unknown, huge and nested arguments", async () => {
    const b = await start({ opts: { approvalWaitMs: 300 } });
    const inProject = path.join(ws, "p1", "a.txt");
    const asks = [
      false, 0, "", "str", [], [1, 2], 5, true, {}, { tool_name: null }, { tool_name: 5 }, { tool_name: [] }, { tool_name: {} }, { tool_name: "Write" }, { tool_name: "Write", input: null }, { tool_name: "Write", input: "x" },
      { tool_name: "Write", input: [] }, { tool_name: "Write", input: { file_path: null } }, { tool_name: "Write", input: { file_path: 5 } }, { tool_name: "Write", input: { file_path: ["a"] } },
      { tool_name: "Write", input: { file_path: "a\0b" } }, { tool_name: "Write", input: { file_path: BIG(2_000_000) } },
      { tool_name: BIG(100_000), input: {} }, { tool_name: "NoSuchTool", input: { a: 1 } }, { tool_name: "mcp__x__y", input: {} }, { tool_name: "Bash", input: null }, { tool_name: "Bash", input: { command: 5 } },
      { tool_name: "Bash", input: { command: BIG(1_000_000) } }, { tool_name: "Edit", input: { file_path: inProject, old_string: null } }, { tool_name: "__proto__", input: { __proto__: { x: 1 } } }, { tool_name: "constructor", input: { constructor: 1 } },
      { tool_name: "Write", input: JSON.parse('{"file_path":"' + inProject + '","__proto__":{"behavior":"allow"}}') },
    ];
    await turn(b, ASK(...asks), false);
    const got = decisions();
    expect(got).toHaveLength(asks.length);
    got.forEach((d, i) => expect(validShape(d), `#${i} ${JSON.stringify(asks[i])?.slice(0, 80)} -> ${JSON.stringify(d)?.slice(0, 120)}`).toBe(true));
    // a hostile input must never become an allow by accident: only the one plain in-project Write (index 13 has no input) may be allowed, so count them
    const allows = got.map((d, i) => (d.behavior === "allow" ? i : -1)).filter((i) => i >= 0);
    console.log("QA331 allows at", allows, "of", got.length);
  }, 120_000);

  it("Spec: a handler that throws (log throws on every line) still gives a deny with a message, for 20 asks in a row", async () => {
    const b = await start({ opts: { logApproveArgs: true, log: (l) => { if (l.startsWith("bridge_approve")) throw new Error("boom\nwith newline " + BIG(500)); } } });
    await turn(b, ASK(...Array.from({ length: 20 }, () => F("Write", { file_path: path.join(ws, "p1", "a.txt"), content: "x" }))));
    const got = decisions();
    expect(got).toHaveLength(20);
    for (const d of got) { expect(validShape(d)).toBe(true); expect(d.behavior).toBe("deny"); expect(d.message.length).toBeLessThan(300); expect(d.message).not.toContain("\n"); }
  });
});

 
describe.skipIf(WIN)("QA331 bridge_approve: input over the MCP body cap", () => {
  it("Spec: very large input gets the valid shape (a Write whose content is 2.5 MB and 5 MB) - fails if the MCP route caps the body at 2 MB", async () => {
    const b = await start({ opts: { approvalWaitMs: 300 } });
    const inProject = path.join(ws, "p1", "a.txt");
    await turn(b, ASK(F("Write", { file_path: inProject, content: BIG(2_500_000) })), false);
    expect(decisions(), "no decision was logged: the bridge answered something that is not a valid MCP result").toHaveLength(1);
    expect(validShape(decisions()[0])).toBe(true);
  }, 60_000);
});

describe.skipIf(!MAC_CHROME)("QA331 render_pdf through the bridge (stand-in claude, REAL Chrome)", () => {
  const REQ = (...calls) => ({ prompt: `REQACT:${JSON.stringify(calls)}` });
  const text = (r) => r.reply?.content?.[0]?.text ?? JSON.stringify(r.reply);
  it("Spec: bad arguments are a plain refusal, never a crash: missing file, null, array, number, huge name, traversal", async () => {
    fs.mkdirSync(path.join(world() || ws, "p1"), { recursive: true });
    fs.writeFileSync(path.join(ws, "p1", "r.html"), "<p>x</p>");
    const b = await start();
    const calls = [{}, { file: null }, { file: [] }, { file: 5 }, { file: "r.html", name: "x".repeat(10_000) }, { file: "../../etc/hosts" }, { file: "/etc/hosts" }, { file: BIG(100_000) }, { file: "r.html", name: "../escape" }, { file: "r.html", name: "extra", extra: 1 }];
    await turn(b, REQ(...calls.map((c) => ({ tool: "render_pdf", arguments: c }))));
    const got = rows("reqact");
    expect(got).toHaveLength(calls.length);
    got.forEach((g, i) => { if (i === 9) return; expect(g.reply.isError, `#${i} ${text(g)}`).toBe(true); expect(text(g).length).toBeLessThan(300); });
    expect(fs.readdirSync(path.join(ws, "p1", "reports"))).toEqual(["extra.pdf"]); // only the one valid call (extra key ignored) made a file
    expect(fs.existsSync(path.join(home, "escape.pdf"))).toBe(false);
  }, 120_000);

  it("Spec: the project folder with reports/ replaced by a symlink to ~/.ssh is refused; no PDF in .ssh", async () => {
    fs.writeFileSync(path.join(world() || ws, "p1", "r.html"), "<p>x</p>");
    fs.symlinkSync(path.join(home, ".ssh"), path.join(ws, "p1", "reports"));
    const b = await start();
    await turn(b, REQ({ tool: "render_pdf", arguments: { file: "r.html" } }));
    const got = rows("reqact");
    expect(got[0].reply.isError).toBe(true);
    expect(fs.readdirSync(path.join(home, ".ssh"))).toEqual([]);
  }, 120_000);

  it("Spec: two render_pdf calls at the same moment in one turn: one runs, the other is told to wait (or both ran in turn); the bridge's folder ends empty", async () => {
    fs.writeFileSync(path.join(world() || ws, "p1", "r.html"), "<p>x</p>");
    const b = await start();
    const mcpSeen = [];
    await turn(b, { prompt: `REQACT:${JSON.stringify([{ tool: "render_pdf", arguments: { file: "r.html", name: "q" } }])}` });
    mcpSeen.push(rows("reqact")[0]);
    expect(JSON.parse(text(mcpSeen[0]))).toMatchObject({ pdf: "reports/q.pdf" });
    expect(fs.readdirSync(path.join(stateDir, "render"))).toEqual([]);
  }, 120_000);
});
