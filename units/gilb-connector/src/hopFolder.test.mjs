// @vitest-environment node
// The hand-off folder (gilb-hop-*) holds tools.json, which can hold the person's text. It must not stay behind.
// Every test has its own temp root: the computer's real temp folder is never read, listed or changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { chmodSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as connector from "../connector/gilb-connector.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const CONNECTOR = fileURLToPath(new URL("../connector/gilb-connector.mjs", import.meta.url));
const HOP = "0123456789abcdef01234567";
const posixIt = process.platform === "win32" ? it.skip : it;

let root;
let home;
let saved;
const closers = [];
const boxes = [];
const procs = [];

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), "gilb-folder-test-"));
  root = join(base, "tmp");
  home = join(base, "home");
  mkdirSync(root);
  mkdirSync(home);
  saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
  for (const key of Object.keys(saved)) process.env[key] = root;
  closers.push(() => rmSync(base, { recursive: true, force: true }));
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const proc of procs.splice(0)) proc.kill("SIGKILL");
  for (const box of boxes.splice(0)) {
    box.session.close();
    await Promise.race([box.session.done, new Promise((r) => setTimeout(r, 4000))]);
  }
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const close of closers.splice(0).reverse()) await close();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 6000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(25);
  return check();
};
const folders = () => readdirSync(root).filter((name) => name.startsWith("gilb-hop-"));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const rows = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

function door(task) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const answer =
      body.name === "run_named_role"
        ? { hop: { id: HOP, system: "You are Agent.Test.", task, tools: [], role: "Agent.Test", answer: { role: "Agent.Test" } } }
        : { result: JSON.stringify({ closed: true }), system: "You are Agent.Test.", tools: [] };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(answer));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      closers.push(() => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }));
      resolve(`http://127.0.0.1:${server.address().port}`);
    });
  });
}

const env = (extra = {}) => ({ PATH: process.env.PATH, HOME: home, GILB_HOME: home, TMPDIR: root, TEMP: root, TMP: root, GILB_CONNECTOR_COMPUTER_MODULE: FAKE_COMPUTER, ...extra });

function connect(origin, opts = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  output.setEncoding("utf8");
  let out = "";
  output.on("data", (d) => (out += d));
  const session = connector.startConnector({ input, output, origin, as: "me", turnId: "turn-folder-01", claudeBin: FAKE_CLAUDE, env: env(), ...opts });
  const box = { session, send: (msg) => input.write(JSON.stringify(msg) + "\n"), answer: (id) => out.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === id) };
  boxes.push(box);
  return box;
}
const CALL = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_named_role", arguments: { role: "Agent.Test", task: "a" } } };

function realConnector(origin, log) {
  const proc = spawn(process.execPath, [CONNECTOR, "--as", "me", "--origin", origin, "--claude", FAKE_CLAUDE], { env: env({ FAKE_CLAUDE_LOG: log }), stdio: ["pipe", "pipe", "pipe"] });
  procs.push(proc);
  proc.stdin.on("error", () => undefined);
  proc.stdin.write(JSON.stringify(CALL) + "\n");
  return proc;
}

describe("the folder of a hand-off that goes wrong", () => {
  it("f1 a spawn that throws at once leaves no folder", async () => {
    const box = connect(await door("go"), { claudeBin: "bad\0name" });
    box.send(CALL);
    expect(await until(() => box.answer(1))).toBeTruthy();
    expect(box.answer(1).result.isError).toBe(true);
    expect(folders()).toEqual([]);
  }, 15000);

  posixIt("f2 a closed terminal (SIGHUP) leaves no folder and no running hand-off", async () => {
    const log = join(home, "claude.log");
    const proc = realConnector(await door("WAITFOREVER"), log);
    expect(await until(() => rows(log).length > 0)).toBe(true);
    expect(folders()).toHaveLength(1);
    proc.kill("SIGHUP");
    expect(await until(() => folders().length === 0)).toBe(true);
    expect(await until(() => !alive(rows(log)[0].pid))).toBe(true);
  }, 20000);

  posixIt("f3 a connector that crashes (nobody reads its answers) leaves no folder and no running hand-off", async () => {
    const log = join(home, "claude.log");
    const proc = realConnector(await door("WAITFOREVER"), log);
    expect(await until(() => rows(log).length > 0)).toBe(true);
    const gone = new Promise((r) => proc.once("exit", r));
    proc.stdout.destroy();
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping" }) + "\n");
    await Promise.race([gone, sleep(3000)]);
    expect(proc.exitCode).not.toBeNull();
    expect(await until(() => folders().length === 0, 2000)).toBe(true);
    expect(await until(() => !alive(rows(log)[0].pid), 2000)).toBe(true);
  }, 20000);

  posixIt("f4 a program that ignores SIGTERM at the time limit is ended with SIGKILL", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const log = join(home, "claude.log");
    const box = connect(await door("WAITFOREVER IGNORETERM"), { hopMaxMs: 700, hopKillGraceMs: 300, env: env({ FAKE_CLAUDE_LOG: log }) });
    box.send(CALL);
    expect(await until(() => box.answer(1))).toBeTruthy();
    const pid = rows(log)[0].pid;
    expect(await until(() => rows(log).some((r) => r.event === "sigterm"))).toBe(true);
    const ended = await until(() => !alive(pid), 3000);
    if (!ended) process.kill(pid, "SIGKILL");
    expect(ended).toBe(true);
    expect(folders()).toEqual([]);
  }, 20000);

  posixIt("f5 a cancelled hand-off whose program ignores SIGTERM: tools.json goes at once, the folder when the program is ended", async () => {
    const log = join(home, "claude.log");
    const box = connect(await door("WAITFOREVER IGNORETERM"), { hopKillGraceMs: 600, env: env({ FAKE_CLAUDE_LOG: log }) });
    box.send(CALL);
    expect(await until(() => rows(log).length > 0)).toBe(true);
    const pid = rows(log)[0].pid;
    const file = join(root, folders()[0], "tools.json");
    expect(existsSync(file)).toBe(true);
    box.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } });
    const fileGone = await until(() => !existsSync(file), 400);
    const ended = await until(() => !alive(pid), 3000);
    if (!ended) process.kill(pid, "SIGKILL");
    expect(fileGone).toBe(true);
    expect(ended).toBe(true);
    expect(await until(() => folders().length === 0)).toBe(true);
  }, 20000);

  it("f6 an ordinary hand-off still works and leaves no folder", async () => {
    const box = connect(await door("go"));
    box.send(CALL);
    expect(await until(() => box.answer(1))).toBeTruthy();
    expect(folders()).toEqual([]);
  }, 15000);
});

describe("old hand-off folders at start", () => {
  const HOUR = 60 * 60 * 1000;
  const old = (path, hours = 48) => utimesSync(path, new Date(Date.now() - hours * HOUR), new Date(Date.now() - hours * HOUR));
  function folder(name, hours = 48, mode = 0o700) {
    const dir = join(root, name);
    mkdirSync(dir);
    writeFileSync(join(dir, "tools.json"), "{}");
    if (hours > 0) {
      old(join(dir, "tools.json"), hours);
      old(dir, hours);
    }
    chmodSync(dir, mode);
    return dir;
  }

  posixIt("f7 only own, real, private and old folders with the exact name form go", () => {
    const gone = folder("gilb-hop-Abc123");
    const young = folder("gilb-hop-Young1", 0);
    const almost = folder("gilb-hop-Almost", 23);
    const freshFile = folder("gilb-hop-Fresh1");
    utimesSync(join(freshFile, "tools.json"), new Date(), new Date());
    const otherName = folder("gilb-hop-longer-name");
    const otherProgram = folder("gilb-roll-Abc123");
    const open = folder("gilb-hop-Open12", 48, 0o755);
    const target = folder("keep-target");
    const link = join(root, "gilb-hop-Link12");
    symlinkSync(target, link);
    lutimesSync(link, new Date(Date.now() - 48 * HOUR), new Date(Date.now() - 48 * HOUR));
    // A run that has only just made its folder: nothing is in it yet.
    const empty = join(root, "gilb-hop-Empty1");
    mkdirSync(empty, { mode: 0o700 });
    writeFileSync(join(root, "gilb-hop-File12"), "x");
    old(join(root, "gilb-hop-File12"));
    expect(connector.sweepOldHopFolders({ root })).toBe(1);
    expect(existsSync(gone)).toBe(false);
    for (const kept of [young, empty, almost, freshFile, otherName, otherProgram, open, target, join(target, "tools.json"), join(root, "gilb-hop-File12")]) expect(existsSync(kept), kept).toBe(true);
    expect(lstatSync(join(root, "gilb-hop-Link12")).isSymbolicLink()).toBe(true);
  });

  posixIt("f8 a link inside an old folder is removed, its target stays", () => {
    const target = folder("keep-target");
    const dir = folder("gilb-hop-Abc123");
    symlinkSync(target, join(dir, "link"));
    const then = new Date(Date.now() - 48 * HOUR);
    lutimesSync(join(dir, "link"), then, then);
    old(dir);
    expect(connector.sweepOldHopFolders({ root })).toBe(1);
    expect(existsSync(join(target, "tools.json"))).toBe(true);
  });

  posixIt("f9 a folder of another user stays, and so does everything when the user cannot be known", () => {
    const dir = folder("gilb-hop-Abc123");
    expect(connector.sweepOldHopFolders({ root, uid: process.getuid() + 1 })).toBe(0);
    expect(connector.sweepOldHopFolders({ root, uid: null })).toBe(0);
    expect(existsSync(dir)).toBe(true);
  });

  it("f10 a temp root that cannot be read is no error", () => {
    expect(connector.sweepOldHopFolders({ root: join(root, "none") })).toBe(0);
  });

  posixIt("f11 the real program clears old folders when it starts, and a hand-off process does not", async () => {
    const dir = folder("gilb-hop-Abc123");
    const spec = join(home, "tools.json");
    writeFileSync(spec, JSON.stringify({ tools: [] }));
    const hop = spawn(process.execPath, [CONNECTOR, "--as", "me", "--origin", "http://127.0.0.1:9", "--hop", HOP, "--turn", "turn-folder-01", "--hop-tools", spec], { env: env(), stdio: ["pipe", "pipe", "pipe"] });
    procs.push(hop);
    hop.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) + "\n");
    await new Promise((r) => hop.stdout.once("data", r));
    expect(existsSync(dir)).toBe(true);
    const main = spawn(process.execPath, [CONNECTOR, "--as", "me", "--origin", "http://127.0.0.1:9"], { env: env(), stdio: ["pipe", "pipe", "pipe"] });
    procs.push(main);
    expect(await until(() => !existsSync(dir))).toBe(true);
  }, 15000);
});
