// @vitest-environment node
/**
 * GitHubSync Step 1, the git save of a LIVE code turn (the stand-in CLI of bgLive.test.mjs, stream-json input, stdin kept open).
 * 4(a): while a save is due, the stream is not finished at turn_end: git_saved / git_error is sent BEFORE turn_end, so a page that stops reading at turn_end has it,
 *       and a page that dropped earlier gets it once from the kept log.
 * 4(b): the save takes a fresh look at the folder when the child exits, so a file written after the last `result` is in the commit.
 * Spec: Step 1 (automatic local commit), P.Rel.NoCorruption / P.Turn.NoDelay; Background job runtime V3 Message.ExactlyOnce.
 * MOCK: the CLI is a stand-in (fake-claude-stream.mjs); the bridge, git and the files are real. The process list is stubbed (no process of the turn survives), as in closeGitSave.test.mjs.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { plainGit } from "./gitTestKit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STREAM = path.join(HERE, "fake-claude-stream.mjs");
const APP = "http://localhost:5197";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  for (let i = 0; i < ms / 15; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error("timed out waiting");
};

let dir, bridge, base, secret, ctlFile, ws;
const opened = [];
const ctl = (cmd) => fs.appendFileSync(ctlFile, JSON.stringify(cmd) + "\n");
const headers = () => ({ "content-type": "application/json", "x-bridge-secret": secret });
afterEach(async () => {
  for (const o of opened.splice(0)) o.abort();
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});
async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-livegit-")));
  ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  ctlFile = path.join(dir, "ctl");
  bridge = createBridge({
    port: 0, claudeBin: STREAM, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", killGraceMs: 300, snapshotMs: 40, liveCloseGraceMs: 60_000,
    procList: async () => [], procListSync: () => [], ...extra.opts,
    env: { ...process.env, FAKE_CLAUDE_LOG: path.join(dir, "claude.log"), FAKE_STREAM_CTL: ctlFile, FAKE_STREAM_MANUAL: "1" },
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
  // 0.8.6: git save is off until chosen; these tests are about the save, so the code folder itself is turned on.
  await fetch(`${base}/v1/git/sync`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ sync: true }) });
}
/** An event-stream response read into frames { id, event, data }. */
function readFrames(res) {
  const o = { frames: [], ended: false, ctl: new AbortController() };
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
  o.names = () => o.frames.map((x) => x.event);
  return o;
}
async function startTurn() {
  const ctlr = new AbortController();
  const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: headers(), body: JSON.stringify({ system: "s", prompt: "work", mode: "code", live: true }) });
  expect(res.status).toBe(200);
  const t = readFrames(res);
  t.ctl = ctlr;
  t.abort = () => ctlr.abort();
  opened.push(t);
  await until(() => t.of("turn_started").length === 1);
  t.turnId = t.of("turn_started")[0].data.turnId;
  return t;
}
async function attach(turnId, after) {
  const ctlr = new AbortController();
  const res = await fetch(`${base}/v1/turns/${turnId}/events?after=${after}`, { headers: headers(), signal: ctlr.signal });
  if (res.status !== 200) return { status: res.status, frames: [], of: () => [], names: () => [] };
  const o = readFrames(res);
  o.status = res.status;
  o.abort = () => ctlr.abort();
  opened.push(o);
  return o;
}
/** How many lines the stand-in CLI has read from its stdin (the claude.log may not exist yet). */
const stdinCount = () => { try { return fs.readFileSync(path.join(dir, "claude.log"), "utf8").split("\n").filter((l) => l.includes('"event":"stdin"')).length; } catch { return 0; } };
const runCount = () => { try { return fs.readFileSync(path.join(dir, "claude.log"), "utf8").split("\n").filter((l) => l.includes('"event":"run"')).length; } catch { return 0; } };
const gitEvents = (t) => t.frames.filter((x) => (x.event === "git_saved" || x.event === "git_error") && x.data?.outside !== true);
const committed = (proj) => plainGit(proj, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").filter(Boolean).sort();
/** One live turn that writes a.txt, answers, writes `late.txt` AFTER the answer, and exits. */
async function lateWriteTurn() {
  const t = await startTurn();
  await until(() => stdinCount() >= 1);
  ctl({ cmd: "init" });
  ctl({ cmd: "write", path: "a.txt", text: "one\n" });
  ctl({ cmd: "result", text: "the reply" });
  await until(() => t.of("message").length === 1);
  await until(() => t.of("files_changed").length >= 1);
  ctl({ cmd: "write", path: "late.txt", text: "written after the last result\n" }); // after the last result, before the child exits
  await until(() => fs.existsSync(path.join(ws, "late.txt")));
  ctl({ cmd: "exit", code: 0 });
  await until(() => t.of("turn_end").length === 1 && t.ended);
  return t;
}

describe("live turn: the save runs before turn_end (4(a))", () => {
  // Spec: Step 1 D4/4(a), ordering: git_saved is in the log AHEAD of turn_end, so a page that finishes at turn_end has already read it.
  it("git_saved comes before turn_end, once", async () => {
    await start();
    const t = await lateWriteTurn();
    const names = t.names();
    expect(t.of("git_saved")).toHaveLength(1);
    expect(names.indexOf("git_saved")).toBeGreaterThan(-1);
    expect(names.indexOf("git_saved")).toBeLessThan(names.indexOf("turn_end"));
    expect(names.at(-1)).toBe("turn_end"); // nothing follows turn_end
    expect(t.of("turn_end")[0].data.reason).toBe("finished");
  });

  // Spec: Step 1 D4/4(a): the same for a failed save: git_error before turn_end (a missing git, as in gitSave.test.mjs).
  it("git_error comes before turn_end, once", async () => {
    await start({ opts: { gitBin: path.join(os.tmpdir(), "no-such-git-binary") } });
    const t = await lateWriteTurn();
    const names = t.names();
    expect(t.of("git_error")).toHaveLength(1);
    expect(t.of("git_saved")).toHaveLength(0);
    expect(names.indexOf("git_error")).toBeLessThan(names.indexOf("turn_end"));
    expect(names.at(-1)).toBe("turn_end");
  });

  // Spec: Step 1 D4/4(a) + Background job runtime V3 Message.ExactlyOnce: the stream drops after turn_end, the page attaches again from the last event it had, and gets the git event from the
  // kept log exactly once; a second attach from the end gets none.
  it("the stream drops after turn_end: the page attaches again and gets git_saved from the kept log exactly once", async () => {
    await start();
    const t = await lateWriteTurn();
    const turnEnd = t.of("turn_end")[0];
    const saved = t.of("git_saved")[0];
    t.abort();
    const again = await attach(t.turnId, saved.id - 1); // the page had read everything up to the event before git_saved
    await until(() => again.ended);
    expect(again.of("git_saved")).toHaveLength(1);
    expect(again.of("git_saved")[0].data).toEqual(saved.data);
    expect(again.frames.map((x) => x.id)).toEqual(t.frames.filter((x) => x.id >= saved.id).map((x) => x.id)); // no gap, no duplicate
    expect(again.names().at(-1)).toBe("turn_end");
    // A later attach from the end of the log gets no git event again (the log was read to its end: the turn is gone).
    const third = await attach(t.turnId, turnEnd.id);
    expect(third.of("git_saved")).toHaveLength(0);
    expect(third.status === 404 || third.frames.length === 0).toBe(true);
  });

  // Spec: Step 1 D4/4(a): a page that dropped while the save was still running (before turn_end) gets git_saved and turn_end from the kept log, once.
  it("the stream drops before the save ends: attaching again gives git_saved once, then turn_end", async () => {
    await start();
    const t = await startTurn();
    await until(() => stdinCount() >= 1);
    ctl({ cmd: "init" });
    ctl({ cmd: "write", path: "a.txt", text: "one\n" });
    ctl({ cmd: "result", text: "the reply" });
    await until(() => t.of("message").length === 1);
    const lastSeen = t.frames.at(-1).id;
    t.abort(); // the page is gone before the child exits
    ctl({ cmd: "exit", code: 0 });
    const again = await until(async () => {
      const a = await attach(t.turnId, lastSeen);
      if (a.status !== 200) return null;
      await until(() => a.ended);
      return a.of("turn_end").length === 1 ? a : null;
    });
    expect(again.of("git_saved")).toHaveLength(1);
    expect(again.names().indexOf("git_saved")).toBeLessThan(again.names().indexOf("turn_end"));
  });
});

describe("live turn: the save takes a fresh look when the child exits (4(b))", () => {
  // Spec: Step 1 4(b), P.Turn.NoDelay / P.Rel.NoCorruption: a file written after the last result and before the child exits is in the commit, and the next turn's check for changes made outside the chat finds none.
  it("a file written after the last result is in the commit; the next turn's outside-changes check shows no files", async () => {
    await start();
    const t = await lateWriteTurn();
    const saved = t.of("git_saved");
    expect(saved).toHaveLength(1);
    expect(saved[0].data.files).toEqual(expect.arrayContaining(["a.txt", "late.txt"]));
    expect(committed(ws)).toEqual(expect.arrayContaining(["a.txt", "late.txt"])); // the commit holds the late file
    expect(plainGit(ws, ["show", "HEAD:late.txt"])).toBe("written after the last result\n");
    expect(plainGit(ws, ["status", "--porcelain"]).split("\n").filter((l) => l && !/^\?\? \.?(gitignore|npmrc)$/.test(l))).toEqual([]); // nothing left unsaved
    // The page was told about the late file too (a second files_changed that lists it).
    expect(t.of("files_changed").at(-1).data.added).toContain("late.txt");
    const commitsAfterTurn1 = Number(plainGit(ws, ["rev-list", "--count", "HEAD"]).trim());
    // The next turn: its pre-turn "outside the chat" check finds no files (no event, no extra commit).
    const t2 = await startTurn();
    await until(() => runCount() >= 2);
    await sleep(300); // the check runs before the child is started; give any event time to arrive
    expect(t2.frames.filter((x) => (x.event === "git_saved" || x.event === "git_error") && x.data?.outside === true)).toEqual([]);
    expect(Number(plainGit(ws, ["rev-list", "--count", "HEAD"]).trim())).toBe(commitsAfterTurn1);
  });

  // Spec: Step 1 4(b): a turn whose files show no change is not skipped by the cached snapshot. In a folder that HAS a repo the bridge's git decides (its `add` and tree
  // comparison in the hardened save: no commit, no event when there is nothing); in a folder with NO repo and no change no git runs at all (no repo is made for nothing).
  // A stand-in git (a script that logs its arguments and runs the real git) shows which of the two happened. POSIX only (a shell script).
  it.skipIf(process.platform === "win32")("no change in the files: with a repo git is asked (no commit, no event); with no repo git is not run", async () => {
    const realGit = (await import("node:child_process")).execFileSync("/usr/bin/env", ["which", "git"], { encoding: "utf8" }).trim();
    const gitLog = path.join(os.tmpdir(), `bridge-livegit-gitlog-${process.pid}-${Date.now()}`);
    fs.writeFileSync(gitLog, "");
    const wrapper = `${gitLog}.sh`;
    fs.writeFileSync(wrapper, `#!/bin/sh\necho "$1" >> "${gitLog}"\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
    try {
      await start({ opts: { gitBin: wrapper } });
      const gitCalls = () => fs.readFileSync(gitLog, "utf8").split("\n").filter(Boolean).length;
      /** A turn that changes no file. Returns the turn and how many git calls ran from the child's exit to turn_end (the pre-turn check has run before the child reads its first line). */
      const idleTurn = async () => {
        const n0 = stdinCount();
        const t = await startTurn();
        await until(() => stdinCount() > n0);
        ctl({ cmd: "init" });
        ctl({ cmd: "result", text: "nothing to change" });
        await until(() => t.of("message").length === 1);
        const atExit = gitCalls();
        ctl({ cmd: "exit", code: 0 });
        await until(() => t.of("turn_end").length === 1 && t.ended);
        return { t, endCalls: gitCalls() - atExit };
      };
      // No repo, no change: git does not run, no repo appears.
      const a = await idleTurn();
      expect(a.endCalls).toBe(0);
      expect(gitCalls()).toBe(0);
      expect(fs.existsSync(path.join(ws, ".git"))).toBe(false);
      expect(gitEvents(a.t)).toEqual([]);
      // A repo with one commit (made by a turn that wrote a file), then a turn that changes nothing.
      const n1 = stdinCount();
      const b = await startTurn();
      await until(() => stdinCount() > n1);
      ctl({ cmd: "init" });
      ctl({ cmd: "write", path: "seed.txt", text: "seed\n" });
      ctl({ cmd: "result", text: "r" });
      await until(() => b.of("message").length === 1);
      ctl({ cmd: "exit", code: 0 });
      await until(() => b.of("turn_end").length === 1 && b.ended);
      expect(fs.existsSync(path.join(ws, ".git"))).toBe(true);
      const commits = Number(plainGit(ws, ["rev-list", "--count", "HEAD"]).trim());
      const c = await idleTurn();
      expect(c.endCalls, "git was asked, after the child's exit, on a turn that changed no file").toBeGreaterThan(0);
      expect(gitEvents(c.t)).toEqual([]);
      expect(Number(plainGit(ws, ["rev-list", "--count", "HEAD"]).trim())).toBe(commits);
    } finally {
      fs.rmSync(gitLog, { force: true });
      fs.rmSync(wrapper, { force: true });
    }
  });
});
