// @vitest-environment node
/**
 * CB1b (test instrument, never shipped): `--claude-instructions=<list>` changes what a Claude AGENT turn's system text carries, and nothing else.
 * Hermetic: the stand-in `claude` (fake-claude.mjs) records its argv; no real Claude or Codex.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createBridge,
  parseCli,
  parseClaudeInstructions,
  claudeAgentSystem,
  STANDARDS_CLAUSE,
  CLAUDE_SIGN_SENTENCE,
  CLAUDE_STD_SENTENCE,
  CLAUDE_CHECK_SENTENCE,
  CLAUDE_FOLLOWRULES_TEXT,
  CLAUDE_FOLLOWRULES_FULL_TEXT,
  CODEX_CHAT_SENTENCE,
  CODEX_CODE_SENTENCE,
  CODEX_MAIN_HANDOFF_SENTENCE,
  CODEX_AGENT_DEPTH_SENTENCE,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { readJsonLines } from "./testJsonLines.mjs";

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });
const itNoWin = process.platform === "win32" ? it.skip : it;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const BUILT = path.join(HERE, "../bridge/bridge.mjs");
const APP = "http://localhost:5197";
const S = "You are the agent.";

const MAIN_CODEX = `${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE}`;
const HAND_CODEX = `${STANDARDS_CLAUSE} ${CODEX_AGENT_DEPTH_SENTENCE}`;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => {
  for (let i = 0; i < ms / 25; i++) {
    const v = await fn();
    if (v) return v;
    await delay(25);
  }
  throw new Error("timed out waiting");
};

let bridge;
let dirs = [];
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  for (const d of dirs) await removeTestDir(d);
  dirs = [];
});

/** Starts a bridge with the stand-in claude; `computer` makes code turns computer-mode turns, `code` gives it a code folder. Returns what a test needs. */
async function start({ claudeInstructions, computer = false, code = true, extra = {} } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-claudeinstr-")));
  dirs.push(dir);
  const logFile = path.join(dir, "claude.log");
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  bridge = createBridge({
    port: 0, claudeBin: FAKE_CLAUDE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin",
    ...(code ? { workspace: ws } : {}),
    ...(computer ? { fullAccess: true } : {}),
    ...(claudeInstructions !== undefined ? { claudeInstructions } : {}),
    ...extra,
    env: { ...process.env, FAKE_CLAUDE_LOG: logFile },
  });
  await bridge.start();
  const base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  const secret = (await res.json()).secret;
  const runs = () => (fs.existsSync(logFile) ? readJsonLines(logFile).filter((r) => r.event === "run") : []);
  const post = async (body) => {
    const r = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: S, prompt: "hello", ...body }) });
    const events = [];
    for (const blk of (await r.text()).split("\n\n")) {
      const e = /event: (.*)/.exec(blk)?.[1];
      const d = /data: (.*)/.exec(blk)?.[1];
      if (e && d) events.push([e, JSON.parse(d)]);
    }
    return { status: r.status, events };
  };
  /** A turn left open (the stand-in waits), so a hand-off can name it as its parent. */
  const openParent = async () => {
    const ctl = new AbortController();
    const r = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: S, prompt: "WAITFOREVER" }) });
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let turnId = "";
    while (!turnId) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const m = /event: start\ndata: (.*)/.exec(buf);
      if (m) turnId = JSON.parse(m[1]).turnId;
    }
    return { turnId, close: () => ctl.abort() };
  };
  return { dir, base, secret, runs, post, openParent };
}

/** The argv with what changes from run to run (session, MCP address, settings) masked and the temp folder named. */
const norm = (argv, dir) => {
  const out = argv.map((a) => a.split(dir).join("<DIR>"));
  for (const flag of ["--mcp-config", "--session-id", "--settings"]) {
    const i = out.indexOf(flag);
    if (i >= 0) out[i + 1] = "<masked>";
  }
  return out;
};
const val = (argv, flag) => argv[argv.indexOf(flag) + 1];

/** The four turn kinds. Each returns the normalised argv of the Claude run it caused. */
async function paneMain(o) {
  const b = await start({ ...o });
  await b.post({});
  return norm(b.runs().at(-1).argv, b.dir);
}
async function paneHand(o) {
  const b = await start({ ...o });
  const parent = await b.openParent();
  await until(() => b.runs().length >= 1);
  const r = await b.post({ parentTurnId: parent.turnId, system: S, prompt: "handoff-body" });
  expect(r.events.find((e) => e[0] === "message")?.[1].content).toBe("echo: handoff-body");
  const argv = b.runs().at(-1).argv;
  parent.close();
  return norm(argv, b.dir);
}
async function folderCode(o) {
  const b = await start({ ...o });
  await b.post({ mode: "code" });
  return norm(b.runs().at(-1).argv, b.dir);
}
async function computerCode(o) {
  const b = await start({ ...o, computer: true });
  await b.post({ mode: "code" });
  return norm(b.runs().at(-1).argv, b.dir);
}
const KINDS = { paneMain, paneHand, folderCode, computerCode };

const FLAGS = ["sign", "codex", "append", "append,codex", "sign,codex", "std", "codex,std", "sign,std", "append,codex,std", "check", "codex,std,check", "append,codex,std,check", "sign,check", "rules", "codex,std,rules", "append,rules", "rulesfull", "codex,std,rulesfull", "append,rulesfull"];
/** What each flag adds to the system text of a main turn and of a hand-off turn, and whether it goes through --append-system-prompt. */
const expectAdd = (flag, kind) => {
  const parts = flag.split(",");
  const hand = kind === "paneHand";
  let add = "";
  if (hand) add = parts.includes("codex") ? HAND_CODEX : "";
  else add = parts.includes("codex") ? MAIN_CODEX : parts.includes("sign") ? CLAUDE_SIGN_SENTENCE : "";
  if (!hand && parts.includes("std")) add = add ? `${add} ${CLAUDE_STD_SENTENCE}` : CLAUDE_STD_SENTENCE;
  if (parts.includes("check")) add = add ? `${add} ${CLAUDE_CHECK_SENTENCE}` : CLAUDE_CHECK_SENTENCE;
  if (parts.includes("rules")) add = add ? `${add}\n\n${CLAUDE_FOLLOWRULES_TEXT}` : CLAUDE_FOLLOWRULES_TEXT;
  if (parts.includes("rulesfull")) add = add ? `${add}\n\n${CLAUDE_FOLLOWRULES_FULL_TEXT}` : CLAUDE_FOLLOWRULES_FULL_TEXT;
  return { sys: add ? `${S}\n\n${add}` : S, append: parts.includes("append") };
};

describe("CB1b constants", () => {
  it("the Codex sentences are byte for byte what they were, built from STANDARDS_CLAUSE", () => {
    expect(STANDARDS_CLAUSE).toBe('When your instructions say "Hands off to" a standard, read that standard with the gilb tools before you act on that step, and follow it over your own habits.');
    expect(CLAUDE_STD_SENTENCE).toBe("When the person asks what a term or method of your standards means or how it works (for example Value, Scale, Status, Tolerable, Goal, Meter, VKT, VDT or Stakeholder), and no agent fits, find the standard that defines it with find_standard, read it with read_record, and answer from that standard over what you know yourself.");
    expect(CLAUDE_CHECK_SENTENCE).toBe("Before you send your answer, read the rules your standards give for how to write it (how to ask a question, the parts of a message, how to end and sign it) if you have not read them in this turn, check your answer against them rule by rule, and fix every line that breaks one.");
    expect(CLAUDE_FOLLOWRULES_TEXT.startsWith("GilbPlatform.FollowRules (rules for every agent, on every turn):\n1. GilbPlatform.FollowRules.ReadFirst: When a step hands off")).toBe(true);
    expect(CLAUDE_FOLLOWRULES_TEXT.split("\n")).toHaveLength(6);
    expect(CLAUDE_FOLLOWRULES_TEXT.endsWith("Answer from that standard over what you know yourself.")).toBe(true);
    expect(CLAUDE_FOLLOWRULES_FULL_TEXT.split("\n")).toHaveLength(9);
    expect(CLAUDE_FOLLOWRULES_FULL_TEXT.startsWith(CLAUDE_FOLLOWRULES_TEXT + "\n\nWhat these rules hand off to:\n")).toBe(true);
    expect(CLAUDE_FOLLOWRULES_FULL_TEXT.endsWith('then "Kai-Zen".')).toBe(true);
    expect(CLAUDE_SIGN_SENTENCE).toBe("Sign the message as your sign-off standard says: after a hand-off, the tag the answer ends with on the line above, and your own tag alone on the last line.");
    expect(CODEX_CHAT_SENTENCE).toBe("Use only the gilb tools. Do not start other agents yourself: when the work needs another agent, use the hand-off tool this chat gives you. When your instructions say \"Hands off to\" a standard, read that standard with the gilb tools before you act on that step, and follow it over your own habits.");
    expect(CODEX_CODE_SENTENCE).toBe("You may read and change files and run commands ONLY inside the chosen folder, and the gilb tools are also available. Do not try to reach any other folder. Do not start other agents yourself: when the work needs another agent, use the hand-off tool this chat gives you. When your instructions say \"Hands off to\" a standard, read that standard with the gilb tools before you act on that step, and follow it over your own habits.");
  });
});

describe("parseClaudeInstructions and claudeAgentSystem", () => {
  it("accepts page and lists of sign, codex, append; refuses the rest", () => {
    expect(parseClaudeInstructions(undefined)).toEqual({ sign: false, codex: false, append: false, std: false, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("page")).toEqual({ sign: false, codex: false, append: false, std: false, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("append,codex")).toEqual({ sign: false, codex: true, append: true, std: false, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("sign,codex,append")).toEqual({ sign: true, codex: true, append: true, std: false, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("std")).toEqual({ sign: false, codex: false, append: false, std: true, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("codex,std")).toEqual({ sign: false, codex: true, append: false, std: true, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("sign,std")).toEqual({ sign: true, codex: false, append: false, std: true, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("append,codex,std")).toEqual({ sign: false, codex: true, append: true, std: true, check: false, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("check")).toEqual({ sign: false, codex: false, append: false, std: false, check: true, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("codex,std,check")).toEqual({ sign: false, codex: true, append: false, std: true, check: true, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("append,codex,std,check")).toEqual({ sign: false, codex: true, append: true, std: true, check: true, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("sign,check")).toEqual({ sign: true, codex: false, append: false, std: false, check: true, rules: false, rulesfull: false });
    expect(parseClaudeInstructions("rules")).toEqual({ sign: false, codex: false, append: false, std: false, check: false, rules: true, rulesfull: false });
    expect(parseClaudeInstructions("codex,std,rules")).toEqual({ sign: false, codex: true, append: false, std: true, check: false, rules: true, rulesfull: false });
    expect(parseClaudeInstructions("append,rules")).toEqual({ sign: false, codex: false, append: true, std: false, check: false, rules: true, rulesfull: false });
    expect(parseClaudeInstructions("rulesfull")).toEqual({ sign: false, codex: false, append: false, std: false, check: false, rules: false, rulesfull: true });
    expect(parseClaudeInstructions("codex,std,rulesfull")).toEqual({ sign: false, codex: true, append: false, std: true, check: false, rules: false, rulesfull: true });
    expect(parseClaudeInstructions("append,rulesfull")).toEqual({ sign: false, codex: false, append: true, std: false, check: false, rules: false, rulesfull: true });
    for (const bad of ["rules,rulesfull", "rulesfull,rules", "page,rulesfull", "rulesfull,page", "rulesfull,", "Rulesfull"]) expect(parseClaudeInstructions(bad)).toBeNull();
    for (const bad of ["page,rules", "rules,page", "rules,", "Rules", "page,check", "check,page", "check,", "Check", "page,std", "std,page", "std,", "Std", "foo", "sign,foo", "page,sign", "sign,", ",sign", "Sign"]) expect(parseClaudeInstructions(bad)).toBeNull();
  });
  it("labels the turn by what applied to it", () => {
    const f = (v, main, hand) => claudeAgentSystem(S, parseClaudeInstructions(v), main, hand).tag;
    expect(f("page", true, false)).toBe("claude-system");
    expect(f("sign", true, false)).toBe("claude-system+sign");
    expect(f("sign", false, true)).toBe("claude-system");
    expect(f("codex", true, false)).toBe("claude-system+codex");
    expect(f("codex", false, true)).toBe("claude-system+codex");
    expect(f("sign,codex", true, false)).toBe("claude-system+codex");
    expect(f("append", true, false)).toBe("claude-append");
    expect(f("append,codex", true, false)).toBe("claude-append+codex");
    expect(f("append,sign", true, false)).toBe("claude-append+sign");
    expect(f("std", true, false)).toBe("claude-system+std");
    expect(f("codex,std", true, false)).toBe("claude-system+codex+std");
    expect(f("sign,std", true, false)).toBe("claude-system+sign+std");
    expect(f("append,codex,std", true, false)).toBe("claude-append+codex+std");
    expect(f("append,std", true, false)).toBe("claude-append+std");
    expect(f("std", false, true)).toBe("claude-system"); // std never touches a hand-off turn
    expect(f("sign,std", false, true)).toBe("claude-system");
    expect(f("codex,std", false, true)).toBe(f("codex", false, true));
    expect(f("append,std", false, true)).toBe("claude-append");
    expect(f("std", false, false)).toBe("claude-system");
    expect(f("check", true, false)).toBe("claude-system+check");
    expect(f("check", false, true)).toBe("claude-system+check");
    expect(f("codex,std,check", true, false)).toBe("claude-system+codex+std+check");
    expect(f("codex,std,check", false, true)).toBe("claude-system+codex+check");
    expect(f("append,codex,std,check", true, false)).toBe("claude-append+codex+std+check");
    expect(f("append,codex,std,check", false, true)).toBe("claude-append+codex+check");
    expect(f("sign,check", true, false)).toBe("claude-system+sign+check");
    expect(f("sign,check", false, true)).toBe("claude-system+check");
    expect(f("rules", true, false)).toBe("claude-system+rules");
    expect(f("rules", false, true)).toBe("claude-system+rules");
    expect(f("codex,std,rules", true, false)).toBe("claude-system+codex+std+rules");
    expect(f("codex,std,rules", false, true)).toBe("claude-system+codex+rules");
    expect(f("append,rules", true, false)).toBe("claude-append+rules");
    expect(f("append,rules", false, true)).toBe("claude-append+rules");
    expect(f("rules", false, false)).toBe("claude-system");
    expect(f("rulesfull", true, false)).toBe("claude-system+rulesfull");
    expect(f("rulesfull", false, true)).toBe("claude-system+rulesfull");
    expect(f("codex,std,rulesfull", true, false)).toBe("claude-system+codex+std+rulesfull");
    expect(f("codex,std,rulesfull", false, true)).toBe("claude-system+codex+rulesfull");
    expect(f("append,rulesfull", true, false)).toBe("claude-append+rulesfull");
    expect(f("append,rulesfull", false, true)).toBe("claude-append+rulesfull");
    expect(f("check", false, false)).toBe("claude-system"); // a web hop (neither): never changed
    expect(f("append", false, false)).toBe("claude-system"); // a web hop (neither): never changed
    expect(claudeAgentSystem("", parseClaudeInstructions("codex"), true, false)).toEqual({ system: "", append: false, tag: "claude-system" });
    expect(claudeAgentSystem("", parseClaudeInstructions("std"), true, false)).toEqual({ system: "", append: false, tag: "claude-system" });
  });
  it("std: exact system text on a main turn; a hand-off turn is the same with and without it; page is untouched", () => {
    const g = (v, main, hand) => claudeAgentSystem(S, parseClaudeInstructions(v), main, hand);
    expect(g("std", true, false).system).toBe(`${S}\n\n${CLAUDE_STD_SENTENCE}`);
    expect(g("codex,std", true, false).system).toBe(`${S}\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}`);
    expect(g("sign,std", true, false).system).toBe(`${S}\n\n${CLAUDE_SIGN_SENTENCE} ${CLAUDE_STD_SENTENCE}`);
    expect(g("append,codex,std", true, false)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}`, append: true, tag: "claude-append+codex+std" });
    for (const [withStd, without] of [["std", "page"], ["sign,std", "sign"], ["codex,std", "codex"], ["append,codex,std", "append,codex"]]) {
      const a = g(withStd, false, true);
      const b = g(without, false, true);
      expect({ system: a.system, append: a.append, tag: a.tag }).toEqual({ system: b.system, append: b.append, tag: b.tag });
    }
    expect(g("page", true, false)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(g("page", false, true)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(g("page", false, false)).toEqual({ system: S, append: false, tag: "claude-system" });
  });
});

describe("CB10c rulesfull: exact text and tag", () => {
  const g = (flag, main, hand) => claudeAgentSystem(S, parseClaudeInstructions(flag), main, hand);
  const R = CLAUDE_FOLLOWRULES_FULL_TEXT;
  it("main turn", () => {
    expect(g("rulesfull", true, false)).toEqual({ system: `${S}\n\n${R}`, append: false, tag: "claude-system+rulesfull" });
    expect(g("codex,std,rulesfull", true, false)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}\n\n${R}`, append: false, tag: "claude-system+codex+std+rulesfull" });
    expect(g("append,rulesfull", true, false)).toEqual({ system: `${S}\n\n${R}`, append: true, tag: "claude-append+rulesfull" });
  });
  it("hand-off turn", () => {
    expect(g("rulesfull", false, true)).toEqual({ system: `${S}\n\n${R}`, append: false, tag: "claude-system+rulesfull" });
    expect(g("codex,std,rulesfull", false, true)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_AGENT_DEPTH_SENTENCE}\n\n${R}`, append: false, tag: "claude-system+codex+rulesfull" });
  });
  it("a turn that is not an agent turn is unchanged, and page is unchanged", () => {
    expect(g("rulesfull", false, false)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(claudeAgentSystem("", parseClaudeInstructions("rulesfull"), true, false)).toEqual({ system: "", append: false, tag: "claude-system" });
    for (const [m, h] of [[true, false], [false, true], [false, false]]) expect(g("page", m, h)).toEqual({ system: S, append: false, tag: "claude-system" });
  });
});

describe("CB10a rules: exact text and tag", () => {
  const g = (flag, main, hand) => claudeAgentSystem(S, parseClaudeInstructions(flag), main, hand);
  const R = CLAUDE_FOLLOWRULES_TEXT;
  it("main turn", () => {
    expect(g("rules", true, false)).toEqual({ system: `${S}\n\n${R}`, append: false, tag: "claude-system+rules" });
    expect(g("codex,std,rules", true, false)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}\n\n${R}`, append: false, tag: "claude-system+codex+std+rules" });
    expect(g("append,rules", true, false)).toEqual({ system: `${S}\n\n${R}`, append: true, tag: "claude-append+rules" });
  });
  it("hand-off turn", () => {
    expect(g("rules", false, true)).toEqual({ system: `${S}\n\n${R}`, append: false, tag: "claude-system+rules" });
    expect(g("codex,std,rules", false, true)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_AGENT_DEPTH_SENTENCE}\n\n${R}`, append: false, tag: "claude-system+codex+rules" });
    expect(g("append,rules", false, true)).toEqual({ system: `${S}\n\n${R}`, append: true, tag: "claude-append+rules" });
  });
  it("a turn that is not an agent turn is unchanged", () => {
    expect(g("rules", false, false)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(claudeAgentSystem("", parseClaudeInstructions("rules"), true, false)).toEqual({ system: "", append: false, tag: "claude-system" });
    expect(claudeAgentSystem("", parseClaudeInstructions("rules"), false, true)).toEqual({ system: "", append: false, tag: "claude-system" });
  });
  it("page is unchanged for main, hand-off and web hop", () => {
    for (const [m, h] of [[true, false], [false, true], [false, false]]) expect(g("page", m, h)).toEqual({ system: S, append: false, tag: "claude-system" });
  });
});

describe("CB9a check: exact text and tag", () => {
  const g = (v, main, hand) => claudeAgentSystem(S, parseClaudeInstructions(v), main, hand);
  it("main turn", () => {
    expect(g("check", true, false)).toEqual({ system: `${S}\n\n${CLAUDE_CHECK_SENTENCE}`, append: false, tag: "claude-system+check" });
    expect(g("codex,std,check", true, false)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`, append: false, tag: "claude-system+codex+std+check" });
    expect(g("append,codex,std,check", true, false)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`, append: true, tag: "claude-append+codex+std+check" });
    expect(g("sign,check", true, false)).toEqual({ system: `${S}\n\n${CLAUDE_SIGN_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`, append: false, tag: "claude-system+sign+check" });
  });
  it("hand-off turn", () => {
    expect(g("check", false, true)).toEqual({ system: `${S}\n\n${CLAUDE_CHECK_SENTENCE}`, append: false, tag: "claude-system+check" });
    expect(g("codex,std,check", false, true)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_AGENT_DEPTH_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`, append: false, tag: "claude-system+codex+check" });
    expect(g("append,codex,std,check", false, true)).toEqual({ system: `${S}\n\n${STANDARDS_CLAUSE} ${CODEX_AGENT_DEPTH_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`, append: true, tag: "claude-append+codex+check" });
    expect(g("sign,check", false, true)).toEqual({ system: `${S}\n\n${CLAUDE_CHECK_SENTENCE}`, append: false, tag: "claude-system+check" });
  });
  it("page is unchanged for main, hand-off and web hop; a turn with no system text or no role is unchanged", () => {
    expect(g("page", true, false)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(g("page", false, true)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(g("page", false, false)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(g("check", false, false)).toEqual({ system: S, append: false, tag: "claude-system" });
    expect(claudeAgentSystem("", parseClaudeInstructions("check"), true, false)).toEqual({ system: "", append: false, tag: "claude-system" });
    expect(claudeAgentSystem("", parseClaudeInstructions("check"), false, true)).toEqual({ system: "", append: false, tag: "claude-system" });
  });
});

describe("page and no flag: the arguments are today's", () => {
  for (const [name, run] of Object.entries(KINDS)) {
    itNoWin(`${name}: no flag and page give the same arguments`, async () => {
      const none = await run({});
      const page = await run({ claudeInstructions: "page" });
      expect(page).toEqual(none);
      // today's shape: the system text is the page's own, in the place it always was
      if (name === "computerCode" || name === "folderCode") expect(val(none, "--append-system-prompt").startsWith(name === "computerCode" ? `${S}\n\n` : "You are working")).toBe(true);
      if (name === "folderCode") expect(val(none, "--system-prompt")).toBe(S);
      if (name.startsWith("pane")) {
        expect(val(none, "--system-prompt")).toBe(S);
        expect(none).not.toContain("--append-system-prompt");
      }
      expect(none).toContain("--system-prompt-snapshot");
    });
  }
});

describe("the flag values change the system text arguments and nothing else", () => {
  for (const flag of FLAGS) {
    for (const [name, run] of Object.entries(KINDS)) {
      itNoWin(`${flag} / ${name}`, async () => {
        const base = await run({});
        const got = await run({ claudeInstructions: flag });
        const { sys, append } = expectAdd(flag, name);
        let want;
        if (name === "computerCode") {
          // already an append: the system text sits first in it, with the added sentence after the text; `append` changes nothing here
          const old = val(base, "--append-system-prompt");
          expect(old.startsWith(`${S}\n\n`)).toBe(true);
          want = [...base];
          want[want.indexOf("--append-system-prompt") + 1] = `${sys}${old.slice(S.length)}`;
        } else if (name === "folderCode") {
          const old = val(base, "--append-system-prompt");
          expect(val(base, "--system-prompt")).toBe(S);
          if (!append) {
            want = [...base];
            want[want.indexOf("--system-prompt") + 1] = sys;
          } else {
            want = [...base];
            want.splice(want.indexOf("--system-prompt"), 2);
            want[want.indexOf("--append-system-prompt") + 1] = `${sys}\n\n${old}`;
          }
        } else {
          expect(val(base, "--system-prompt")).toBe(S);
          want = [...base];
          if (!append) want[want.indexOf("--system-prompt") + 1] = sys;
          else {
            want.splice(want.indexOf("--system-prompt"), 2);
            want.splice(want.indexOf("--system-prompt-snapshot") + 2, 0, "--append-system-prompt", sys);
          }
        }
        expect(got).toEqual(want);
        // and the literal values
        if (name === "computerCode") expect(val(got, "--append-system-prompt").startsWith(`${sys}\n\nYou are working on the person's own computer`)).toBe(true);
        else if (name === "folderCode") {
          if (append) { expect(got).not.toContain("--system-prompt"); expect(val(got, "--append-system-prompt").startsWith(`${sys}\n\nYou are working in the code folder "MyCode"`)).toBe(true); }
          else expect(val(got, "--system-prompt")).toBe(sys);
        } else if (append) { expect(got).not.toContain("--system-prompt"); expect(val(got, "--append-system-prompt")).toBe(sys); }
        else { expect(val(got, "--system-prompt")).toBe(sys); expect(got).not.toContain("--append-system-prompt"); }
      });
    }
  }

  itNoWin("the literal strings of a pane main turn under every value", async () => {
    const lit = {
      sign: `You are the agent.\n\n${CLAUDE_SIGN_SENTENCE}`,
      codex: `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE}`,
      append: "You are the agent.",
      "append,codex": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE}`,
      "sign,codex": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE}`,
      std: `You are the agent.\n\n${CLAUDE_STD_SENTENCE}`,
      "codex,std": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}`,
      "sign,std": `You are the agent.\n\n${CLAUDE_SIGN_SENTENCE} ${CLAUDE_STD_SENTENCE}`,
      "append,codex,std": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}`,
      check: `You are the agent.\n\n${CLAUDE_CHECK_SENTENCE}`,
      "codex,std,check": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`,
      "append,codex,std,check": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`,
      "sign,check": `You are the agent.\n\n${CLAUDE_SIGN_SENTENCE} ${CLAUDE_CHECK_SENTENCE}`,
      rules: `You are the agent.\n\n${CLAUDE_FOLLOWRULES_TEXT}`,
      "codex,std,rules": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}\n\n${CLAUDE_FOLLOWRULES_TEXT}`,
      "append,rules": `You are the agent.\n\n${CLAUDE_FOLLOWRULES_TEXT}`,
      rulesfull: `You are the agent.\n\n${CLAUDE_FOLLOWRULES_FULL_TEXT}`,
      "codex,std,rulesfull": `You are the agent.\n\n${STANDARDS_CLAUSE} ${CODEX_MAIN_HANDOFF_SENTENCE} ${CLAUDE_STD_SENTENCE}\n\n${CLAUDE_FOLLOWRULES_FULL_TEXT}`,
      "append,rulesfull": `You are the agent.\n\n${CLAUDE_FOLLOWRULES_FULL_TEXT}`,
    };
    for (const [flag, want] of Object.entries(lit)) {
      const a = await paneMain({ claudeInstructions: flag });
      expect(val(a, flag.startsWith("append") ? "--append-system-prompt" : "--system-prompt")).toBe(want);
    }
  });

  itNoWin("helper sentences stay after the added text (pane turn with helpers)", async () => {
    const b = await start({ claudeInstructions: "sign" });
    await b.post({ helpers: { writing: "opus" } });
    const sp = val(b.runs().at(-1).argv, "--system-prompt");
    expect(sp.startsWith(`${S}\n\n${CLAUDE_SIGN_SENTENCE}\n\n`)).toBe(true);
    expect(sp.length).toBeGreaterThan(`${S}\n\n${CLAUDE_SIGN_SENTENCE}\n\n`.length);
  });
});

describe("the flag on the command line", () => {
  it("parseCli reads both spellings; absent is undefined; a bare flag is empty", () => {
    expect(parseCli([]).claudeInstructions).toBeUndefined();
    expect(parseCli(["--claude-instructions=append,codex"]).claudeInstructions).toBe("append,codex");
    expect(parseCli(["--claude-instructions", "sign"]).claudeInstructions).toBe("sign");
    expect(parseCli(["--claude-instructions="]).claudeInstructions).toBe("");
  });

  it("main() refuses foo, an empty value and page inside a list, with one line", () => {
    for (const flags of [["--claude-instructions=foo"], ["--claude-instructions="], ["--claude-instructions=page,sign"], ["--claude-instructions=page,std"], ["--claude-instructions=page,check"], ["--claude-instructions=page,rules"], ["--claude-instructions=page,rulesfull"], ["--claude-instructions=rules,rulesfull"]]) {
      const r = spawnSync(process.execPath, [BUILT, ...flags, "--claude", FAKE_CLAUDE, "--codex", "/no/such", "--port", "0"], { encoding: "utf8", timeout: 15000 });
      expect(r.status).toBe(2);
      expect(String(r.stderr).trim().split("\n")).toEqual(["--claude-instructions must be page, or a comma list of sign, codex, append, std, check, rules and rulesfull; use rules or rulesfull, not both."]);
    }
  });

  it("the banner names the choice on its own line (page by default)", async () => {
    const net = await import("node:net");
    const runBanner = async (flags) => {
      const { spawn } = await import("node:child_process");
      const state = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-claudeinstr-banner-"));
      dirs.push(state);
      const port = await new Promise((r) => { const sv = net.createServer(); sv.listen(0, "127.0.0.1", () => { const p = sv.address().port; sv.close(() => r(p)); }); });
      const child = spawn(process.execPath, [BUILT, "--port", String(port), "--claude", FAKE_CLAUDE, "--codex", "/no/such", "--state-dir", state, "--allow-origin", APP, ...flags], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: state } });
      let out = "";
      let exited = false;
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("exit", () => { exited = true; });
      try {
        await until(() => out.includes("Claude instructions:") || exited, 20000);
        return out.split("\n").filter((l) => l.includes("Claude instructions:"));
      } finally {
        try { process.kill(child.pid, "SIGTERM"); } catch { /* gone */ }
        await until(() => exited, 10000).catch(() => { try { process.kill(child.pid, "SIGKILL"); } catch { /* gone */ } });
      }
    };
    expect(await runBanner([])).toEqual(["  Claude instructions: page (default)"]);
    expect(await runBanner(["--claude-instructions=append,codex"])).toEqual(["  Claude instructions: append,codex"]);
    expect(await runBanner(["--claude-instructions=sign,std"])).toEqual(["  Claude instructions: sign,std"]);
    expect(await runBanner(["--claude-instructions=codex,std,check"])).toEqual(["  Claude instructions: codex,std,check"]);
    expect(await runBanner(["--claude-instructions=codex,std,rules"])).toEqual(["  Claude instructions: codex,std,rules"]);
  });
});
