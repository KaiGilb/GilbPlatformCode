// The machine-wide lock for full test runs (test/full-run-lock.mjs). Every case uses its own scratch lock folder,
// and the vitest runs it starts are on a tiny project in a temp folder, never on this suite.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript on purpose, so another repo can copy it unchanged
import { isFullRun } from "./full-run-lock.mjs";

const LOCK_FILE = fileURLToPath(new URL("./full-run-lock.mjs", import.meta.url));
const VITEST = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));

let scratch = "";
let locks = "";
let project = "";
let log = "";
const children: ChildProcess[] = [];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "full-run-lock-"));
  locks = join(scratch, "locks");
  project = join(scratch, "project");
  log = join(scratch, "log");
  mkdirSync(project);
  symlinkSync(fileURLToPath(new URL("../node_modules", import.meta.url)), join(project, "node_modules")); // as in a real repo
  writeFileSync(log, "");
  writeFileSync(join(project, "vitest.config.mjs"), `export default { test: { globals: true, include: ["*.test.js"], globalSetup: [${JSON.stringify(LOCK_FILE)}] } };\n`);
  writeFileSync(
    join(project, "a.test.js"),
    `const fs = require("node:fs");
test("slow", async () => {
  const note = (word) => fs.appendFileSync(process.env.LOG, word + " " + process.env.WHO + " " + fs.existsSync(process.env.FULL_TEST_LOCK_DIR + "/full-test-run/owner.json") + "\\n");
  note("start");
  await new Promise((r) => setTimeout(r, Number(process.env.HOLD_MS || 0)));
  note("end");
}, 60000);
`,
  );
});

afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); // only our own
  chmodSync(scratch, 0o700);
  rmSync(scratch, { recursive: true, force: true });
});

function environment(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of ["CI", "FULL_TEST_LOCK", "FULL_TEST_LOCK_WAIT_MIN"]) delete env[name];
  return { ...env, FULL_TEST_LOCK_DIR: locks, FULL_TEST_LOCK_POLL_MS: "100", LOG: log, ...extra };
}

function start(args: string[], extra: Record<string, string> = {}) {
  const child = spawn(process.execPath, args, { cwd: project, env: environment(extra) });
  children.push(child);
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const done = new Promise<{ code: number | null; output: string }>((resolve) => child.on("close", (code) => resolve({ code, output })));
  return { child, done };
}

const vitestRun = (args: string[] = [], extra: Record<string, string> = {}) => start([VITEST, "run", "--root", project, ...args], extra);
const lines = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
const ownerFile = () => join(locks, "full-test-run", "owner.json");

function writeOwner(owner: Record<string, unknown>) {
  mkdirSync(join(locks, "full-test-run"), { recursive: true });
  writeFileSync(ownerFile(), JSON.stringify({ repo: "/some/repo", branch: "other", takenAt: new Date().toISOString(), token: "t-old", ...owner }));
}

/** A live holder that is not an ancestor of the runs under test. */
function liveHolder() {
  const { child } = start(["-e", "setTimeout(() => {}, 120000)"]);
  writeOwner({ pid: child.pid }); // no start time recorded: judged by the pid alone
}

async function until(condition: () => boolean, ms = 30_000) {
  const end = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 50));
  }
}

// Skipped on Windows: these cases use POSIX things (ps, chmod, a symlinked node_modules), and this unit's Windows job runs every test file.
describe.skipIf(process.platform === "win32")("full-run lock", () => {
  it("two full runs started together run one after the other", async () => {
    const one = vitestRun([], { WHO: "one", HOLD_MS: "4000" });
    const two = vitestRun([], { WHO: "two", HOLD_MS: "4000" });
    const results = await Promise.all([one.done, two.done]);
    expect(results.map((r) => r.code)).toEqual([0, 0]);
    expect(results.map((r) => r.output).join("")).not.toContain("warning:");
    const [a, b, c, d] = lines().map((l) => l.split(" "));
    expect([a![0], b![0], c![0], d![0]]).toEqual(["start", "end", "start", "end"]);
    expect([a![2], c![2]]).toEqual(["true", "true"]);
    expect(results.map((r) => r.output).join("")).toMatch(/waiting: a full test run is held by .*project \(branch .*, pid \d+\) since /);
    expect(existsSync(join(locks, "full-test-run"))).toBe(false);
  }, 90_000);

  it.each([[["a.test"]], [["-t", "slow"]]])("a filtered run (%j) does not wait", async (args) => {
    liveHolder();
    const result = await vitestRun(args, { WHO: "f" }).done;
    expect(result.code).toBe(0);
    expect(result.output).not.toContain("full-test-run lock");
    expect(readFileSync(ownerFile(), "utf8")).toContain("t-old");
  }, 60_000);

  it.each([
    ["the pid is gone", { pid: 999_999_999 }],
    ["the pid belongs to another process now", { pid: process.pid, processStart: "Thu Jan  1 00:00:00 1970" }],
  ])("takes over a stale lock: %s", async (_name, owner) => {
    writeOwner(owner);
    const result = await vitestRun([], { WHO: "s", FULL_TEST_LOCK_WAIT_MIN: "0.5" }).done;
    expect(result.code).toBe(0);
    expect(lines()[0]).toBe("start s true");
    expect(existsSync(join(locks, "full-test-run"))).toBe(false);
  }, 60_000);

  it("a run killed while holding leaves only a stale lock", async () => {
    const first = vitestRun([], { WHO: "killed", HOLD_MS: "30000" });
    await until(() => lines().length > 0);
    first.child.kill("SIGTERM");
    await first.done;
    const second = await vitestRun([], { WHO: "next", FULL_TEST_LOCK_WAIT_MIN: "0.5" }).done;
    expect(second.code).toBe(0);
  }, 90_000);

  it("ten processes race for one stale lock and one at a time holds it", async () => {
    writeOwner({ pid: 999_999_999 });
    const script = join(scratch, "racer.mjs");
    writeFileSync(
      script,
      `import { appendFileSync } from "node:fs";
import { acquireFullRunLock } from ${JSON.stringify(pathToFileURL(LOCK_FILE).href)};
const release = await acquireFullRunLock(process.cwd());
appendFileSync(process.env.LOG, "in " + process.pid + "\\n");
await new Promise((r) => setTimeout(r, 200));
appendFileSync(process.env.LOG, "out " + process.pid + "\\n");
release();
`,
    );
    const results = await Promise.all(Array.from({ length: 10 }, () => start([script], { FULL_TEST_LOCK_POLL_MS: "25" }).done));
    expect(results.map((r) => r.code)).toEqual(Array(10).fill(0));
    expect(results.map((r) => r.output).join("")).not.toContain("WITHOUT");
    const entries = lines().map((l) => l.split(" "));
    expect(entries).toHaveLength(20);
    for (let i = 0; i < 20; i += 2) {
      expect([entries[i]![0], entries[i + 1]![0]]).toEqual(["in", "out"]);
      expect(entries[i + 1]![1]).toBe(entries[i]![1]);
    }
    expect(readdirSync(locks).filter((n) => !n.includes(".stale-"))).toEqual([]);
  }, 90_000);

  it.each([{ CI: "true" }, { FULL_TEST_LOCK: "off" }])("takes no lock with %j", async (extra) => {
    const free = await vitestRun([], { WHO: "c", ...extra }).done;
    expect(free.code).toBe(0);
    expect(lines()[0]).toBe("start c false");
    liveHolder();
    const held = await vitestRun([], { WHO: "c", ...extra }).done;
    expect(held.code).toBe(0);
    expect(held.output).not.toContain("waiting");
  }, 60_000);

  it("only warns when the locks folder cannot be written", async () => {
    mkdirSync(locks);
    chmodSync(locks, 0o500);
    const result = await vitestRun([], { WHO: "w" }).done;
    chmodSync(locks, 0o700);
    expect(result.code).toBe(0);
    expect(result.output.match(/warning: running WITHOUT the lock/g)).toHaveLength(1);
    expect(lines()).toContain("end w false");
  }, 60_000);

  it("stops with a non-zero exit at the wait limit, and leaves the holder alone", async () => {
    liveHolder();
    const holder = children[0]!;
    const result = await vitestRun([], { WHO: "t", FULL_TEST_LOCK_WAIT_MIN: "0.02" }).done;
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("gave up after FULL_TEST_LOCK_WAIT_MIN=0.02");
    expect(lines()).toEqual([]);
    expect(holder.exitCode).toBeNull();
    expect(readFileSync(ownerFile(), "utf8")).toContain("t-old");
  }, 60_000);

  it("a run started by the holder itself does not wait for its parent", async () => {
    writeOwner({ pid: process.pid });
    const result = await vitestRun([], { WHO: "n", FULL_TEST_LOCK_WAIT_MIN: "0.2" }).done;
    expect(result.code).toBe(0);
    expect(readFileSync(ownerFile(), "utf8")).toContain("t-old");
  }, 60_000);

  it("tells a full run from a filtered one", async () => {
    const full = async (command: string, config: Record<string, unknown> = {}) => isFullRun(config, ["node", ...command.split(" ")]);
    for (const command of ["/x/vitest.mjs", "/x/.bin/vitest run", "/x/vitest run --reporter verbose", "/x/vitest run -c vitest.config.ts", "/x/vitest --run --bail 1", "/x/vitest run --shard 1/2"]) {
      expect(await full(command), command).toBe(true);
    }
    for (const command of ["/x/vitest run test/a.test.ts", "/x/vitest esm", "/x/vitest run --reporter verbose esm", "/x/vitest list", "/x/script.mjs"]) {
      expect(await full(command), command).toBe(false);
    }
    for (const config of [{ watch: true }, { testNamePattern: /x/ }, { changed: true }, { related: ["a"] }, { dir: "test" }]) {
      expect(await full("/x/vitest run", config), JSON.stringify(config)).toBe(false);
    }
  });
});
