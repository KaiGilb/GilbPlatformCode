// @vitest-environment node
// The start-of-save sweep of a dead bridge's leftovers in .git tries each entry on its own (src/gitSweep.ts).
// Before: one catch wrapped the whole loop, so the first removal that threw ended the sweep, and a dead process's index lock met later stayed and made the save refuse.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { saveTurnToGit } from "../bridge/bridge.mjs";
import { sweepDeadLeftovers } from "./gitSweep.ts";
import { committedFiles } from "./gitTestKit.mjs";

const temps = [];
const children = [];
afterEach(() => {
  for (const c of children.splice(0)) c.kill("SIGKILL");
  for (const t of temps.splice(0)) {
    spawnSync("chmod", ["-R", "u+rwx", t]); // an unremovable folder of a test must be removable for the clean-up
    fs.rmSync(t, { recursive: true, force: true });
  }
});
const tmp = (p) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  temps.push(d);
  return d;
};
/** A pid proved dead: a short child that was started and has exited (its pid answers ESRCH). */
const deadPid = () => {
  const r = spawnSync(process.execPath, ["-e", ""]);
  expect(r.status).toBe(0);
  expect(() => process.kill(r.pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
  return r.pid;
};
/** A pid proved alive: a child that waits until the test ends. */
const livePid = () => {
  const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  children.push(c);
  expect(() => process.kill(c.pid, 0)).not.toThrow();
  return c.pid;
};
const OWN = /^gilb-bridge-(?:q|index|ref)-\d+-[0-9a-f]{8}(?:\.lock|\.tmp)?$/;
const gone = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === "ESRCH";
  }
};

describe("P.Rel.NoCorruption, the sweep of a dead bridge's leftovers tries each entry on its own", () => {
  // Wrong reading: one entry that cannot be removed ends the whole sweep, so the dead process's index lock listed after it stays.
  // Spec: P.Rel.NoCorruption — the next save always commits after a crash
  it("helper: an entry whose removal throws, listed first, does not stop the removal of the dead lock listed after it", () => {
    const dead = deadPid();
    const stuck = `gilb-bridge-q-${dead}-aaaaaaaa`;
    const lock = `gilb-bridge-index-${dead}-bbbbbbbb.lock`;
    const removed = [];
    const lines = [];
    sweepDeadLeftovers({
      gitDir: "/g",
      isOwnName: (n) => OWN.test(n),
      pidGone: gone,
      ownPid: process.pid,
      log: (l) => lines.push(l),
      listNames: () => [stuck, lock],
      remove: (full) => {
        if (full === path.join("/g", stuck)) throw Object.assign(new Error("denied"), { code: "EACCES" });
        removed.push(full);
      },
    });
    expect(removed).toEqual([path.join("/g", lock)]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(stuck);
    expect(lines[0]).toContain("EACCES");
  });

  // Wrong reading: the sweep removes every bridge-named entry it finds, or only trusts the name and not the pid.
  // Spec: P.Rel.NoCorruption — the next save always commits after a crash
  it("helper: an entry of this process, of a live process, or of another name is never removed", () => {
    const live = livePid();
    const names = [`gilb-bridge-index-${process.pid}-aaaaaaaa.lock`, `gilb-bridge-index-${live}-bbbbbbbb.lock`, `gilb-bridge-q-${live}-cccccccc`, "index.lock", `other-${deadPid()}-dddddddd.lock`];
    const removed = [];
    sweepDeadLeftovers({ gitDir: "/g", isOwnName: (n) => OWN.test(n), pidGone: gone, ownPid: process.pid, listNames: () => names, remove: (f) => removed.push(f) });
    expect(removed).toEqual([]);
  });

  // Wrong reading: a failed listing of the git folder is dropped without a word.
  // Spec: P.Rel.NoCorruption — the next save always commits after a crash
  it("helper: a folder that cannot be listed is logged with its error, not dropped", () => {
    const lines = [];
    sweepDeadLeftovers({
      gitDir: "/g",
      isOwnName: () => true,
      pidGone: gone,
      ownPid: process.pid,
      log: (l) => lines.push(l),
      listNames: () => {
        throw Object.assign(new Error("no"), { code: "EIO" });
      },
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("EIO");
  });

  // Wrong reading: with an unremovable dead-pid folder in .git (named to be met first), the dead lock stays and the save refuses.
  // Spec: P.Rel.NoCorruption — the next save always commits after a crash
  it("save: an unremovable dead-pid quarantine folder does not keep the dead lock; the next save commits", async () => {
    const repo = tmp("bridge-sweep-");
    const priv = tmp("bridge-sweepp-");
    const save = (id) => saveTurnToGit({ folder: repo, summary: id, turnId: id, env: process.env, privateDir: priv });
    fs.writeFileSync(path.join(repo, "base.txt"), "base");
    expect((await save("base")).ok).toBe(true);
    const gd = path.join(repo, ".git");
    const dead = deadPid();
    // The stuck folder's name sorts before the lock's ("-aaaaaaaa" before "-bbbbbbbb.lock"), so a sorted listing meets it first; the helper test above does not depend on the order.
    const stuck = path.join(gd, `gilb-bridge-index-${dead}-aaaaaaaa`);
    fs.mkdirSync(stuck);
    fs.writeFileSync(path.join(stuck, "x"), "x");
    fs.chmodSync(stuck, 0o500);
    const lock = path.join(gd, `gilb-bridge-index-${dead}-bbbbbbbb.lock`);
    fs.writeFileSync(lock, "");
    fs.writeFileSync(path.join(repo, "next.txt"), "next");
    const r = await save("next");
    expect(r.ok, r.ok ? "" : r.reason).toBe(true);
    expect(fs.existsSync(lock)).toBe(false);
    expect(committedFiles(repo)).toContain("next.txt");
  });

  // Wrong reading: the sweep removes a lock named by a running process, or the save goes past it.
  // Spec: P.Rel.NoCorruption — the next save always commits after a crash
  it("save: a quarantine lock named by a live process stays, and the save is refused", async () => {
    const repo = tmp("bridge-sweepl-");
    const priv = tmp("bridge-sweeplp-");
    const save = (id) => saveTurnToGit({ folder: repo, summary: id, turnId: id, env: process.env, privateDir: priv });
    fs.writeFileSync(path.join(repo, "base.txt"), "base");
    expect((await save("base")).ok).toBe(true);
    const lock = path.join(repo, ".git", `gilb-bridge-index-${livePid()}-bbbbbbbb.lock`);
    fs.writeFileSync(lock, "");
    fs.writeFileSync(path.join(repo, "next.txt"), "next");
    const r = await save("next");
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.reason).toContain("Another git is busy");
    expect(fs.existsSync(lock)).toBe(true);
  });
});
