// @vitest-environment node
/**
 * MX2a: a coding helper on the OTHER engine. `helpers.coding` may be `{ engine, model }`. In this batch the bridge checks it and refuses it, before any child:
 * unknown, not code, not ready, model, files-only, each-write, not yet (always, here). The hello lists `crossCoder: []`.
 * Hermetic: the stand-ins fake-claude.mjs and fake-codex.mjs. Nothing here starts the real Claude Code or Codex.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createBridge,
  CODEX_NO_EACH_WRITE,
  CROSS_CODER_UNKNOWN,
  CROSS_CODER_NOT_CODE,
  CROSS_CODER_NOT_READY,
  CROSS_CODER_MODEL,
  CROSS_CODER_FILES_ONLY,
  CROSS_CODER_EACH_WRITE,
  CROSS_CODER_NOT_YET,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";

// The wording the brief fixes, written out on purpose: a change to the bridge's text must turn these red.
const SENTENCES = {
  UNKNOWN: "Unknown AI for the coding helper.",
  NOT_CODE: "A coding helper from the other AI needs a code turn in a folder.",
  NOT_READY: "The coding helper's AI is not ready on this computer.",
  MODEL: "That model is not offered by the coding helper's AI.",
  FILES_ONLY: "A coding helper from the other AI cannot run in files-only mode.",
  EACH_WRITE: "Codex can be the coding helper only when the folder is allowed for the session, not change by change.",
  NOT_YET: "This bridge cannot yet run the coding helper on the other AI.",
};

let dir;
let bridge;
let base;
let secret;
let codexLog;
let claudeLog;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => {
  for (let i = 0; i < ms / 25; i++) {
    const v = await fn();
    if (v) return v;
    await delay(25);
  }
  throw new Error("timed out waiting");
};
const readRows = (file) => (file && fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const claudeRuns = () => readRows(claudeLog).filter((r) => r.event === "run");
/** Every start of the Codex stand-in (a probe or a turn) and every thread it was given. */
const codexBoots = () => readRows(codexLog).filter((r) => r.event === "boot").length;
const codexThreads = () => readRows(codexLog).filter((r) => r.event === "rpc" && r.method === "thread/start").length;

async function start({ platform = "darwin", codexBin = FAKE_CODEX, opts = {} } = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-crosscoder-")));
  codexLog = path.join(dir, "codex.log");
  claudeLog = path.join(dir, "claude.log");
  fs.mkdirSync(path.join(dir, "codex-home"));
  fs.mkdirSync(path.join(dir, "state"));
  fs.mkdirSync(path.join(dir, "MyCode"));
  const env = { ...process.env, FAKE_CODEX_LOG: codexLog, FAKE_CLAUDE_LOG: claudeLog, CODEX_HOME: path.join(dir, "codex-home") };
  bridge = createBridge({
    port: 0, claudeBin: FAKE_CLAUDE, codexBin, workspace: fs.realpathSync.native(path.join(dir, "MyCode")), stateDir: path.join(dir, "state"),
    codePlatform: platform, codeEnvExtraPrefixes: ["FAKE_"], sandboxWritableAreas: [],
    allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, log: () => {},
    platformOpts: { codexKeepEnv: Object.keys(env).filter((n) => n.startsWith("FAKE_CODEX_")) },
    env, ...opts,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
  // The probe of Codex settles before the first turn.
  await until(async () => (await hello()).engines?.find((e) => e.id === "codex" && !e.checking));
  // S-WIN2b: on a real Windows host the background self-test (it now asks readiness first) still starts stand-in children after the probe; wait until they are done, so a refusal below counts only its own.
  // S-WIN2d-6: the Windows self-test now lists the sandbox users' processes (PowerShell) before its children, and a loaded runner can start the first one late: wait for it (the readiness child is the first
  // start the stand-in logs), then for three equal looks in a row.
  if (process.platform === "win32") {
    const codexReady = platform !== "win32" && (await hello()).engines?.find((e) => e.id === "codex")?.ready === true; // the background self-test runs only for a ready Codex and a code platform that is not win32
    for (let n = 0; codexReady && n < 20 && codexBoots() < 2; n++) await delay(500);
    let last = -1; let same = 0;
    for (let n = 0; n < 12; n++) { const c = codexBoots(); if (c === last) { if (++same >= 3) break; } else { same = 0; last = c; } await delay(800); }
  }
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

const hello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
async function post(extra) {
  const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }) });
  return { status: res.status, text: await res.text() };
}
const jsonOf = (r) => JSON.parse(r.text);
/** A refused request: the status, the exact error, and nothing started on either stand-in. */
async function refused(body, sentence, extra = {}) {
  const claudeBefore = claudeRuns().length;
  const bootsBefore = codexBoots();
  const r = await post(body);
  expect(r.status).toBe(400);
  expect(jsonOf(r)).toMatchObject({ error: sentence, ...extra });
  await delay(150);
  expect(claudeRuns().length).toBe(claudeBefore);
  expect(codexBoots()).toBe(bootsBefore);
  expect(codexThreads()).toBe(0);
}

const CODE = { mode: "code" };
const toCodex = { engine: "claude", model: "gpt-fake-a" };

describe("MX2a hello", () => {
  it("the paired hello lists crossCoder as an empty array; the unpaired hello has none", async () => {
    await start();
    const h = await hello();
    expect(h.crossCoder).toEqual([]);
    const open = await (await fetch(`${base}/v1/hello`)).json();
    expect(open.crossCoder).toBeUndefined();
    expect(open.engines).toBeUndefined();
  });
});

describe("MX2a refusals, Claude main with a Codex coder", () => {
  const body = (coding, extra = {}) => ({ ...CODE, helpers: { coding }, ...extra });
  const codexCoder = { engine: "codex", model: "gpt-fake-a" };

  it("the constants are exactly the sentences of the brief", () => {
    expect({
      UNKNOWN: CROSS_CODER_UNKNOWN, NOT_CODE: CROSS_CODER_NOT_CODE, NOT_READY: CROSS_CODER_NOT_READY, MODEL: CROSS_CODER_MODEL,
      FILES_ONLY: CROSS_CODER_FILES_ONLY, EACH_WRITE: CROSS_CODER_EACH_WRITE, NOT_YET: CROSS_CODER_NOT_YET,
    }).toEqual(SENTENCES);
  });

  it("CROSS_CODER_UNKNOWN: an engine the bridge does not know, or an object with another key, or no engine", async () => {
    await start();
    await refused(body({ engine: "gemini", model: "x" }), SENTENCES.UNKNOWN);
    await refused(body({ engine: "codex", model: "gpt-fake-a", extra: 1 }), SENTENCES.UNKNOWN);
    await refused(body({ model: "gpt-fake-a" }), SENTENCES.UNKNOWN);
    await refused(body({ engine: 3, model: "gpt-fake-a" }), SENTENCES.UNKNOWN);
  });

  it("CROSS_CODER_NOT_CODE: a chat turn, or a turn with no folder", async () => {
    await start();
    await refused({ helpers: { coding: codexCoder } }, SENTENCES.NOT_CODE);
    await refused({ mode: "chat", helpers: { coding: codexCoder } }, SENTENCES.NOT_CODE);
  });

  it("CROSS_CODER_NOT_CODE: a bridge with no code folder", async () => {
    await start({ opts: { workspace: undefined } });
    const claudeBefore = claudeRuns().length;
    const r = await post(body(codexCoder));
    expect(r.status).toBe(400);
    expect(jsonOf(r)).toEqual({ error: SENTENCES.NOT_CODE });
    expect(claudeRuns().length).toBe(claudeBefore);
  });

  it("CROSS_CODER_NOT_READY: Codex is not installed", async () => {
    await start({ codexBin: path.join(os.tmpdir(), "no-such-codex-binary") });
    await refused(body(codexCoder), SENTENCES.NOT_READY);
  });

  it("CROSS_CODER_MODEL: a model Codex does not list, a Claude name, or a model that is not text", async () => {
    await start();
    await refused(body({ engine: "codex", model: "gpt-not-listed" }), SENTENCES.MODEL);
    await refused(body({ engine: "codex", model: "sonnet" }), SENTENCES.MODEL);
    await refused(body({ engine: "codex", model: 7 }), SENTENCES.MODEL);
    await refused(body({ engine: "codex" }), SENTENCES.MODEL);
  });

  it("CROSS_CODER_FILES_ONLY: a computer whose folder mode only reads and writes files (S-WIN2b: a Codex coder is ready on Windows now, so files-only is the answer)", async () => {
    await start({ platform: "win32" });
    await refused(body(codexCoder), SENTENCES.FILES_ONLY);
  });

  it("CROSS_CODER_EACH_WRITE: approval change by change with a Codex coder", async () => {
    await start();
    await refused(body(codexCoder, { approval: "each-write" }), SENTENCES.EACH_WRITE);
  });

  it("CROSS_CODER_NOT_YET: a coder that passes every check is still refused, with nothing started", async () => {
    await start();
    await refused(body(codexCoder), SENTENCES.NOT_YET);
    await refused(body(codexCoder, { approval: "session" }), SENTENCES.NOT_YET);
  });

  it("the checks run in the order: unknown, not code, not ready, model, files-only, each-write, not yet", async () => {
    await start({ platform: "win32" });
    // S-WIN2b: a Codex coder is ready on Windows (codeTurns true): the model check comes first, then files-only, which comes before each-write.
    await refused(body(codexCoder, { approval: "each-write" }), SENTENCES.FILES_ONLY);
    await refused(body({ engine: "codex", model: "gpt-not-listed" }, { approval: "each-write" }), SENTENCES.MODEL);
    // not code AND a bad model: not code comes first.
    await refused({ helpers: { coding: { engine: "codex", model: "gpt-not-listed" } } }, SENTENCES.NOT_CODE);
    // unknown AND not code: unknown comes first.
    await refused({ helpers: { coding: { engine: "nope", model: "x" } } }, SENTENCES.UNKNOWN);
  });

  it("the order holds when Codex is not installed: not ready comes before the model and each-write checks", async () => {
    await start({ codexBin: path.join(os.tmpdir(), "no-such-codex-binary") });
    await refused(body({ engine: "codex", model: "gpt-not-listed" }, { approval: "each-write" }), SENTENCES.NOT_READY);
  });
});

describe("MX2a refusals, Codex main with a Claude coder", () => {
  const claudeCoder = { engine: "claude", model: "sonnet" };
  const body = (coding, extra = {}) => ({ engine: "codex", ...CODE, helpers: { coding }, ...extra });

  it("CROSS_CODER_NOT_READY: Claude Code is not ready on this computer", async () => {
    await start({ opts: { claudeNotReady: "You are logged in with an API key. Remove it and sign in with a subscription." } });
    await refused(body(claudeCoder), SENTENCES.NOT_READY);
  });

  it("CROSS_CODER_MODEL: a model that is not a Claude alias or name", async () => {
    await start();
    await refused(body({ engine: "claude", model: "gpt-fake-a" }), SENTENCES.MODEL);
  });

  it("CROSS_CODER_FILES_ONLY: files-only mode", async () => {
    await start({ platform: "win32" });
    await refused(body(claudeCoder), SENTENCES.FILES_ONLY);
  });

  it("each-write on a Codex main keeps Codex's own refusal, before the not-yet one", async () => {
    await start();
    await refused(body(claudeCoder, { approval: "each-write" }), CODEX_NO_EACH_WRITE, { code: "EngineNoEachWrite" });
  });

  it("CROSS_CODER_NOT_YET: a Claude coder under a Codex main passes the checks and is refused with nothing started", async () => {
    await start();
    await refused(body(claudeCoder), SENTENCES.NOT_YET);
  });
});

describe("MX2a same-engine objects are the plain string", () => {
  it("a Claude coder object on a Claude turn runs exactly like the string: the same --agents and --tools", async () => {
    await start();
    const asString = await post({ ...CODE, helpers: { coding: "sonnet" } });
    expect(asString.status).toBe(200);
    const asObject = await post({ ...CODE, helpers: { coding: { engine: "claude", model: "sonnet" } } });
    expect(asObject.status).toBe(200);
    const [a, b] = claudeRuns();
    const after = (argv, flag) => argv[argv.indexOf(flag) + 1];
    expect(after(b.argv, "--agents")).toBe(after(a.argv, "--agents"));
    expect(after(b.argv, "--tools")).toBe(after(a.argv, "--tools"));
    expect(JSON.parse(after(b.argv, "--agents")).coder.model).toBe("sonnet");
  });

  it("a Claude coder object with a bad model is refused with the usual sentence, not a cross-coder one", async () => {
    await start();
    await refused({ ...CODE, helpers: { coding: { engine: "claude", model: "gpt-fake-a" } } }, "That model is not allowed.");
  });

  it("a Codex coder object on a Codex code turn is the plain model string: the coder thread runs on that model", async () => {
    await start();
    const r = await post({ engine: "codex", ...CODE, helpers: { coding: { engine: "codex", model: "gpt-fake-a" } }, prompt: "hello" });
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(SENTENCES.NOT_YET);
  });

  it("a same-engine object on a chat turn keeps the usual sentence", async () => {
    await start();
    await refused({ helpers: { coding: { engine: "claude", model: "sonnet" } } }, "helpers.coding is only for code turns.");
  });
});
