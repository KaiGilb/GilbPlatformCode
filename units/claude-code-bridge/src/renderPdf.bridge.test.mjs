// @vitest-environment node
// 0.5.2, two things on the bridge itself, with the stand-in `claude` (it calls the bridge's MCP tools like the real CLI) and a throwaway home:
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

describe("R2 validApproval (the shape guard)", () => {
  it("lets a valid allow or deny through unchanged; anything else becomes a deny, never an allow", () => {
    const allow = { behavior: "allow", updatedInput: { a: 1 } };
    const deny = { behavior: "deny", message: "no" };
    expect(validApproval(allow)).toBe(allow);
    expect(validApproval(deny)).toBe(deny);
    for (const bad of [undefined, null, 5, "allow", [], {}, { behavior: "allow" }, { behavior: "allow", updatedInput: null }, { behavior: "allow", updatedInput: [] }, { behavior: "allow", updatedInput: "x" },
      { behavior: "deny" }, { behavior: "deny", message: "" }, { behavior: "deny", message: 3 }, { behavior: "maybe", message: "x" }]) {
      const v = validApproval(bad);
      expect(v.behavior, JSON.stringify(bad)).toBe("deny");
      expect(validShape(v)).toBe(true);
    }
  });
});

describe("R2 bridge_approve answers a valid shape on every branch (table, through the MCP tool)", () => {
  it("allow, protected deny, outside-area deny, bad tool name, bad input path, asked then declined, asked then unanswered (timeout)", async () => {
    const b = await start({ opts: { approvalWaitMs: 300 } });
    const inProject = path.join(ws, "p1", "a.txt");
    const rowsIn = [
      F("Write", { file_path: inProject, content: "x" }), // allow
      F("Write", { file_path: path.join(home, ".ssh", "id"), content: "x" }), // protected
      F("Write", { file_path: path.join(home, "elsewhere.txt"), content: "x" }), // outside the writable areas
      F("Bad Tool!", {}), // bad tool name
      F("Write", { file_path: "", content: "x" }), // bad path
      F("Bash", { command: "sudo true", description: "asked" }), // asked, declined
    ];
    await turn(b, ASK(...rowsIn), false);
    const got = decisions();
    expect(got).toHaveLength(rowsIn.length);
    for (const d of got) expect(validShape(d), JSON.stringify(d)).toBe(true);
    expect(got.map((d) => d.behavior)).toEqual(["allow", "deny", "deny", "deny", "deny", "deny"]);
    expect(got[5].message).toBe("The person declined.");
    // Unanswered: the timeout is a deny with a message.
    fs.rmSync(logFile);
    await turn(b, ASK(F("Bash", { command: "sudo true", description: "asked" })), null);
    expect(decisions()).toEqual([{ behavior: "deny", message: "The person did not answer." }]);
  }, 30_000);

  it("a decideApproval that throws becomes a deny that says where to write (log made to throw: the one natural throw in the path)", async () => {
    const b = await start({ opts: { logApproveArgs: true, log: (l) => { if (l.startsWith("bridge_approve raw arguments")) throw new Error("log disk full"); } } });
    await turn(b, ASK(F("Write", { file_path: path.join(ws, "p1", "a.txt"), content: "x" })));
    const [d] = decisions();
    expect(validShape(d)).toBe(true);
    expect(d.behavior).toBe("deny");
    expect(d.message).toBe("The bridge could not decide this request: log disk full. Write inside the project folder instead.");
  });

  it("a turn the bridge does not ask in (Windows folder mode, files only) answers a deny, not an MCP error", async () => {
    const b = await start({ full: false, opts: { codePlatform: "win32" } });
    await turn(b, ASK(F("Write", { file_path: path.join(ws, "p1", "a.txt"), content: "x" })));
    const [d] = decisions();
    expect(d).toEqual({ behavior: "deny", message: "The bridge does not ask for approvals in this turn. Write inside the project folder instead." });
  });
});

describe("R2 a large request: a Write whose content is 3 MB is still answered with a valid shape (the MCP route takes up to 16 MB, not 2 MB)", () => {
  it("3 MB of content: a valid allow, not an HTTP 413", async () => {
    const b = await start();
    await turn(b, ASK(F("Write", { file_path: path.join(ws, "p1", "big.txt"), content: "a".repeat(3 * 1024 * 1024) })));
    const got = decisions();
    expect(got).toHaveLength(1);
    expect(validShape(got[0])).toBe(true);
    expect(got[0].behavior).toBe("allow");
  }, 60_000);
});

describe.skipIf(process.platform === "win32")("R2 the temp folder and $TMPDIR (writeBlock, with the areas the sandbox uses)", () => {
  const home0 = "/Users/someone";
  const po = { home: home0, places: protectedPlaces(home0), base: "/Users/someone/MyCode/p1", ci: true };
  const areas = writableAreas(home0, "/Users/someone/MyCode", [os.tmpdir()]);
  it("/tmp/claude-502/x.txt and /private/tmp/claude-502/x.txt are allowed (null)", () => {
    expect(writeBlock("/tmp/claude-502/x.txt", po, areas, [])).toBeNull();
    // /private/tmp is macOS only (there /tmp is a link to it); on Linux it is not a temp folder at all.
    if (process.platform === "darwin") expect(writeBlock("/private/tmp/claude-502/x.txt", po, areas, [])).toBeNull();
  });
  it("a literal unexpanded $TMPDIR/x.txt is NOT the temp folder: it resolves under the project and is allowed there (observed, nothing decided)", () => {
    expect(writeBlock("$TMPDIR/x.txt", po, areas, [])).toBeNull();
    // ... and the same text under a project OUTSIDE the writable areas is refused, which proves it is read as <base>/$TMPDIR/x.txt:
    expect(writeBlock("$TMPDIR/x.txt", { ...po, base: "/Users/someone/Documents" }, areas, [])).toMatch(/Writes are allowed only/);
  });
});

describe("R1 wiring: render_pdf on the bridge", () => {
  const REQ = (...calls) => ({ prompt: `REQACT:${JSON.stringify(calls)}` });
  const html = `<!doctype html><html><body><div style="page-break-after: always">One</div><div>Two</div></body></html>`;
  const text = (r) => r.reply?.content?.[0]?.text ?? JSON.stringify(r.reply);
  it("is offered to a sandboxed code turn in a project, not to an each-write turn", async () => {
    const b = await start();
    await turn(b, REQ());
    expect(rows("reqactTools").at(-1).tools.map((t) => t.name)).toContain("render_pdf");
    const t = rows("reqactTools").at(-1).tools.find((x) => x.name === "render_pdf");
    expect(t.inputSchema.required).toEqual(["file"]);
    expect(t.description).toMatch(/^Make a PDF from an HTML file in this project\./);
    fs.rmSync(logFile);
    await turn(b, { ...REQ(), approval: "each-write" });
    expect(rows("reqactTools").at(-1).tools.map((x) => x.name)).not.toContain("render_pdf");
  });
  it("answers itself: a refusal is isError with one sentence; a good file gives { pdf, pages, bytes } and a second run does not overwrite (REAL Chrome when present)", async () => {
    fs.writeFileSync(path.join(world() || ws, "p1", "r.html"), html);
    const b = await start();
    const hasChrome = process.platform === "darwin" && fs.existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    await turn(b, REQ({ tool: "render_pdf", arguments: { file: "../x.html" } }, { tool: "render_pdf", arguments: { file: "r.txt" } }, ...(hasChrome ? [{ tool: "render_pdf", arguments: { file: "r.html", name: "r" } }, { tool: "render_pdf", arguments: { file: "r.html", name: "r" } }] : [])));
    const got = rows("reqact");
    expect(got[0].reply.isError).toBe(true);
    expect(text(got[0])).toMatch(/inside the project|does not exist/);
    expect(got[1].reply.isError).toBe(true);
    if (hasChrome) {
      expect(JSON.parse(text(got[2]))).toMatchObject({ pdf: "reports/r.pdf", pages: 2 });
      expect(JSON.parse(text(got[3]))).toMatchObject({ pdf: "reports/r-2.pdf", pages: 2 });
      expect(fs.readdirSync(path.join(stateDir, "render"))).toEqual([]); // the bridge's own folder is empty again
    }
  }, 120_000);
  it("counts against the turn's tool budget", async () => {
    fs.writeFileSync(path.join(world() || ws, "p1", "r.html"), html);
    const b = await start({ opts: { maxToolCalls: 1 } });
    await turn(b, REQ({ tool: "render_pdf", arguments: { file: "nope.html" } }, { tool: "render_pdf", arguments: { file: "nope.html" } }));
    const got = rows("reqact");
    expect(text(got[0])).toMatch(/does not exist/); // the first call ran (and was spent)
    expect(got[1].reply.isError).toBe(true);
    expect(text(got[1])).toMatch(/used all its tool rounds/);
  }, 60_000);
});
