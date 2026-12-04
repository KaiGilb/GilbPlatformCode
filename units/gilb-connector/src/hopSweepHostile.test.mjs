// @vitest-environment node
// Agent.Tester, PR #340: hostile cases for sweepOldHopFolders. Nothing outside the rule may be removed.
// Every test has a temp root of its own (inside the TMPDIR the vitest config redirects). The computer's real temp folder is never touched.
// HOSTILE_CONNECTOR_MJS (optional) names another build of the connector, to run these tests against a mutated copy. The default is the built connector.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CONNECTOR = process.env.HOSTILE_CONNECTOR_MJS ?? fileURLToPath(new URL("../connector/gilb-connector.mjs", import.meta.url));
const connector = await import(CONNECTOR);
const FAKE_CLAUDE = join(HERE, "fake-claude.mjs");
const FAKE_COMPUTER = join(HERE, "fake-computer.mjs");
const HOP = "0123456789abcdef01234567";
const HOUR = 3600 * 1000;
const posixIt = process.platform === "win32" ? it.skip : it;

let base, root, outside, home;
const cleanups = [];
const procs = [];
beforeEach(() => {
  expect(tmpdir().includes("gilb-test-"), "the tests' own temp root must be in force: " + tmpdir()).toBe(true);
  base = mkdtempSync(join(tmpdir(), "gilb-hostile-"));
  root = join(base, "root");
  outside = join(base, "outside");
  home = join(base, "home");
  for (const d of [root, outside, home]) mkdirSync(d);
});
afterEach(() => {
  for (const p of procs.splice(0)) p.kill("SIGKILL");
  for (const c of cleanups.splice(0).reverse()) c();
  try { chmodSync(root, 0o700); } catch {}
  rmSync(base, { recursive: true, force: true });
});

const ago = (hours) => new Date(Date.now() - hours * HOUR);
/** A folder in the shape runChild makes, aged. */
function folder(name, { hours = 48, mode = 0o700, parent = root } = {}) {
  const dir = join(parent, name);
  mkdirSync(dir);
  writeFileSync(join(dir, "tools.json"), "{\"userText\":\"secret\"}", { mode: 0o600 });
  if (hours > 0) {
    utimesSync(join(dir, "tools.json"), ago(hours), ago(hours));
    utimesSync(dir, ago(hours), ago(hours));
  }
  chmodSync(dir, mode);
  return dir;
}
/** A link made under umask 077, so it has no group/other bits and only the link/type rule can keep it (macOS honours the umask for links). */
function privateLink(target, path, hours = 48) {
  const old = process.umask(0o077);
  try { symlinkSync(target, path); } finally { process.umask(old); }
  lutimesSync(path, ago(hours), ago(hours));
}
function outsideTree() {
  const dir = join(outside, "precious");
  mkdirSync(dir);
  writeFileSync(join(dir, "keep.txt"), "keep");
  utimesSync(join(dir, "keep.txt"), ago(100), ago(100));
  utimesSync(dir, ago(100), ago(100));
  return dir;
}

describe("sweepOldHopFolders, hostile", () => {
  posixIt("h0 control: an old, own, private, exact-name folder goes (the sweep does work here)", () => {
    const d = folder("gilb-hop-Abc123");
    expect(connector.sweepOldHopFolders({ root })).toBe(1);
    expect(existsSync(d)).toBe(false);
  });

  posixIt("h1 an old REGULAR FILE with the exact folder name (mode 0600) is kept", () => {
    const f = join(root, "gilb-hop-Abc123");
    writeFileSync(f, "data", { mode: 0o600 });
    utimesSync(f, ago(48), ago(48));
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(readFileSync(f, "utf8")).toBe("data");
  });

  posixIt("h1b an old regular file named exactly gilb-hop-x (the brief's name) is kept", () => {
    const f = join(root, "gilb-hop-x");
    writeFileSync(f, "data", { mode: 0o600 });
    utimesSync(f, ago(48), ago(48));
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(existsSync(f)).toBe(true);
  });

  posixIt("h2 an old symlink (no group/other bits) to a directory outside the root: link and target tree survive", () => {
    const target = outsideTree();
    const link = join(root, "gilb-hop-Link12");
    privateLink(target, link);
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(target, "keep.txt"), "utf8")).toBe("keep");
  });

  posixIt("h2b the same link with the default umask (group/other bits set)", () => {
    const target = outsideTree();
    const link = join(root, "gilb-hop-Link12");
    symlinkSync(target, link);
    lutimesSync(link, ago(48), ago(48));
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(target, "keep.txt"), "utf8")).toBe("keep");
  });

  posixIt("h3 an old symlink to a file: link and file survive", () => {
    const file = join(outside, "f.txt");
    writeFileSync(file, "x");
    const link = join(root, "gilb-hop-Link34");
    privateLink(file, link);
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("x");
  });

  posixIt("h3b a dangling old symlink is kept and does not throw", () => {
    const link = join(root, "gilb-hop-Dang12");
    privateLink(join(outside, "nothing"), link);
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  });

  posixIt("h4 a NEW folder (younger than the stale time) is kept, also one just under the limit", () => {
    const young = folder("gilb-hop-Young1", { hours: 0 });
    const almost = folder("gilb-hop-Almst1", { hours: 23.9 });
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(existsSync(young) && existsSync(almost)).toBe(true);
  });

  posixIt("h4b a folder just over the limit goes (boundary)", () => {
    const over = folder("gilb-hop-Over12", { hours: 24.1 });
    expect(connector.sweepOldHopFolders({ root })).toBe(1);
    expect(existsSync(over)).toBe(false);
  });

  posixIt("h5 old folders whose name only contains gilb-hop-, differs in case, or has another length: kept", () => {
    const names = ["my-gilb-hop-Abc123", "GILB-HOP-Upp123", "Gilb-Hop-Mix123", "gilb-hop-Abc12", "gilb-hop-Abc1234", "gilb-hop-", "gilb-hop-Abc12!", "gilb-hop-Abc123.bak"];
    const dirs = names.map((n) => folder(n));
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    for (const d of dirs) expect(existsSync(d), d).toBe(true);
  });

  posixIt("h6 an old folder of another uid is kept (tested through the uid option; no root to chown)", () => {
    const d = folder("gilb-hop-Other1");
    expect(connector.sweepOldHopFolders({ root, uid: process.getuid() + 1 })).toBe(0);
    expect(connector.sweepOldHopFolders({ root, uid: 0 })).toBe(process.getuid() === 0 ? 1 : 0);
    expect(existsSync(d) || process.getuid() === 0).toBe(true);
  });

  posixIt("h6b an old folder open to group/other (mode 0750, 0705) is kept", () => {
    const a = folder("gilb-hop-Mode50", { mode: 0o750 });
    const b = folder("gilb-hop-Mode05", { mode: 0o705 });
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(existsSync(a) && existsSync(b)).toBe(true);
  });

  posixIt("h7 an old folder holding a link to an outside file and one to an outside directory: the outside things survive, the folder may go", () => {
    const file = join(outside, "f.txt");
    writeFileSync(file, "x");
    const target = outsideTree();
    const d = folder("gilb-hop-Inner1");
    symlinkSync(file, join(d, "to-file"));
    symlinkSync(target, join(d, "to-dir"));
    for (const n of ["to-file", "to-dir"]) lutimesSync(join(d, n), ago(48), ago(48));
    utimesSync(d, ago(48), ago(48));
    const removed = connector.sweepOldHopFolders({ root });
    expect(removed).toBe(1);
    expect(readFileSync(file, "utf8")).toBe("x");
    expect(readFileSync(join(target, "keep.txt"), "utf8")).toBe("keep");
  });

  posixIt("h7b an old folder with a NESTED fresh file (two levels down) is removed: the sweep reads only direct entries (limit, stated)", () => {
    const d = folder("gilb-hop-Deep12");
    mkdirSync(join(d, "sub"));
    writeFileSync(join(d, "sub", "fresh.txt"), "new");
    utimesSync(join(d, "sub"), ago(48), ago(48));
    utimesSync(d, ago(48), ago(48));
    // The stated behaviour: only direct entries count. A fresh file one level down does not protect the folder.
    expect(connector.sweepOldHopFolders({ root })).toBe(1);
  });

  posixIt("h8 an old folder with ONE fresh direct entry (a live hand-off just wrote created-vaults) is kept", () => {
    const d = folder("gilb-hop-Live12");
    writeFileSync(join(d, "created-vaults"), "ns\n");
    expect(connector.sweepOldHopFolders({ root })).toBe(0);
    expect(existsSync(d)).toBe(true);
  });

  it("h9 a root that does not exist, a root that is a file, and a root that is not readable: no throw, 0", () => {
    expect(connector.sweepOldHopFolders({ root: join(base, "none") })).toBe(0);
    const file = join(base, "afile");
    writeFileSync(file, "x");
    expect(connector.sweepOldHopFolders({ root: file })).toBe(0);
    if (process.platform !== "win32" && process.getuid() !== 0) {
      const d = folder("gilb-hop-Abc123");
      chmodSync(root, 0o000);
      expect(() => connector.sweepOldHopFolders({ root })).not.toThrow();
      expect(connector.sweepOldHopFolders({ root })).toBe(0);
      chmodSync(root, 0o700);
      expect(existsSync(d)).toBe(true);
    }
  });

  posixIt("h9b a folder that cannot be listed (mode 0300) or removed (read-only parent inside) does not throw and does not stop the next folder", () => {
    const stuck = folder("gilb-hop-Stuck1", { mode: 0o300 });
    const fine = folder("gilb-hop-Fine12");
    let n;
    expect(() => (n = connector.sweepOldHopFolders({ root }))).not.toThrow();
    expect(existsSync(fine)).toBe(false);
    chmodSync(stuck, 0o700);
    expect(n).toBe(1);
  });

  posixIt("h10 never throws on a root of 300 folders and links mixed", () => {
    for (let i = 0; i < 100; i++) folder("gilb-hop-" + String(i).padStart(6, "x"), { hours: 0 });
    const target = outsideTree();
    for (let i = 0; i < 100; i++) privateLink(target, join(root, "gilb-hop-L" + String(i).padStart(5, "0")));
    for (let i = 0; i < 100; i++) folder("gilb-hop-O" + String(i).padStart(5, "0"));
    expect(connector.sweepOldHopFolders({ root })).toBe(100);
    expect(readdirSync(root).filter((n) => n.startsWith("gilb-hop-"))).toHaveLength(200);
    expect(readFileSync(join(target, "keep.txt"), "utf8")).toBe("keep");
  });
});

describe("a live hand-off of another connector process", () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (check, ms = 8000) => {
    const end = Date.now() + ms;
    while (!check() && Date.now() < end) await sleep(25);
    return check();
  };
  const folders = () => readdirSync(root).filter((n) => n.startsWith("gilb-hop-"));
  const rows = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const env = (extra = {}) => ({ PATH: process.env.PATH, HOME: home, GILB_HOME: home, TMPDIR: root, TEMP: root, TMP: root, GILB_CONNECTOR_COMPUTER_MODULE: FAKE_COMPUTER, ...extra });
  const CALL = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_named_role", arguments: { role: "Agent.Test", task: "a" } } };

  function door(task) {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const answer = body.name === "run_named_role"
        ? { hop: { id: HOP, system: "You are Agent.Test.", task, tools: [], role: "Agent.Test", answer: { role: "Agent.Test" } } }
        : { result: JSON.stringify({ closed: true }), system: "You are Agent.Test.", tools: [] };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(answer));
    });
    return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
      cleanups.push(() => { server.closeAllConnections?.(); server.close(); });
      resolve(`http://127.0.0.1:${server.address().port}`);
    }));
  }
  function start(origin, log, withCall) {
    const p = spawn(process.execPath, [CONNECTOR, "--as", "me", "--origin", origin, "--claude", FAKE_CLAUDE], { env: env({ FAKE_CLAUDE_LOG: log }), stdio: ["pipe", "pipe", "pipe"] });
    procs.push(p);
    p.stdin.on("error", () => undefined);
    if (withCall) p.stdin.write(JSON.stringify(CALL) + "\n");
    return p;
  }

  posixIt("l1 a second connector started while a first one has a live hand-off (younger than the stale time) leaves that folder and program alone", async () => {
    const origin = await door("WAITFOREVER");
    const log = join(home, "a.log");
    start(origin, log, true);
    expect(await until(() => rows(log).length > 0)).toBe(true);
    const [live] = folders();
    expect(live).toBeTruthy();
    const old = folder("gilb-hop-Dead12"); // an old dead one next to it, so we know the sweep ran
    const second = start(origin, join(home, "b.log"), false);
    expect(await until(() => !existsSync(old))).toBe(true);
    expect(existsSync(join(root, live, "tools.json"))).toBe(true);
    expect(alive(rows(log)[0].pid)).toBe(true);
    second.kill("SIGKILL");
  }, 25000);

  posixIt("l2 states a limit: a live folder unchanged for over 24 h is swept by a second connector", async () => {
    const origin = await door("WAITFOREVER");
    const log = join(home, "a.log");
    start(origin, log, true);
    expect(await until(() => rows(log).length > 0)).toBe(true);
    const [live] = folders();
    const dir = join(root, live);
    for (const n of readdirSync(dir)) utimesSync(join(dir, n), ago(48), ago(48));
    utimesSync(dir, ago(48), ago(48));
    start(origin, join(home, "b.log"), false);
    const swept = await until(() => !existsSync(dir), 5000);
    // The limit, asserted as it is today: the sweep cannot tell a live folder that has not changed for over 24 h from a dead one.
    // If the sweep ever learns to tell them apart, this test must be changed on purpose.
    expect(swept).toBe(true);
    expect(alive(rows(log)[0].pid)).toBe(true);
  }, 25000);
});
