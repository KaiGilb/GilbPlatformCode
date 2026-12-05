// @vitest-environment node
// S1G: an index.lock the bridge itself made and was killed holding is recovered by the next save, whatever the machine's load.
// Spec: P.Rel.NoCorruption (no lock is left behind; the repo stays valid; every file written before the last save is committed).
// A lock left by the killed save used to be proved only by its birth time being within 1 s of the call record's start. Once the
// checked index is renamed onto index.lock the lock keeps that index's older birth time, so it was never proved and every later save
// said "Another git is busy ... index.lock" (seen as the failing final save of P.Rel.NoCorruption on loaded machines).
import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { saveTurnToGit } from "../bridge/bridge.mjs";
import { committedFiles, fsckOk } from "./gitTestKit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const temps = [];
afterEach(() => {
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true });
});
const tmp = (p) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  temps.push(d);
  return d;
};
const save = (repo, priv, id) => saveTurnToGit({ folder: repo, summary: id, turnId: id, env: process.env, privateDir: priv });
const recordFile = (priv, gitDir) => path.join(priv, "calls", `${crypto.createHash("sha256").update(gitDir).digest("hex").slice(0, 32)}.json`);
const killedAt = async (point) => {
  const repo = tmp("bridge-git-ilk-");
  const priv = tmp("bridge-git-ilkp-");
  fs.writeFileSync(path.join(repo, "base.txt"), "base");
  expect((await save(repo, priv, "base")).ok).toBe(true);
  const r = spawnSync(process.execPath, [path.join(HERE, "gitSaveKillAtRunner.mjs"), repo, priv, point], { encoding: "utf8" });
  expect(r.signal).toBe("SIGKILL");
  return { repo, priv };
};

describe.skipIf(process.platform === "win32")("P.Rel.NoCorruption, a lock the killed bridge itself made (S1G)", () => {
  for (const point of ["beforeIndexLockRename", "beforeIndexRename", "beforeRefRename"]) {
    it(`killed ${point}: the next save recovers the lock, commits, and leaves the repo valid`, async () => {
      const { repo, priv } = await killedAt(point);
      const gd = path.join(repo, ".git");
      // The state is the one planted by the kill, not an empty tree: a lock of the bridge's own is there (the ref lock when the index is done).
      expect(fs.existsSync(path.join(gd, point === "beforeRefRename" ? "refs/heads" : "index.lock"))).toBe(true);
      const next = await save(repo, priv, "next");
      expect(next.ok, next.ok ? "" : next.reason).toBe(true);
      expect(fs.existsSync(path.join(gd, "index.lock"))).toBe(false);
      expect(fs.readdirSync(path.join(gd, "refs", "heads")).filter((f) => f.endsWith(".lock"))).toEqual([]);
      expect(fsckOk(repo)).toBe(true);
      expect(committedFiles(repo)).toContain("killed.txt");
    });
  }

  it("beforeIndexRename: the lock is removed only by the proof; with the dead bridge's record naming another file the lock is another git's and stays", async () => {
    const { repo, priv } = await killedAt("beforeIndexRename");
    const gd = path.join(repo, ".git");
    const rf = recordFile(priv, gd);
    const rec = JSON.parse(fs.readFileSync(rf, "utf8"));
    expect(rec.idxSrc?.rel).toBeTruthy(); // the record names the lock-to-be before the rename
    rec.idxSrc.ino = String(BigInt(rec.idxSrc.ino) + 12345n); // as if the lock were some other file
    rec.directGit = true; // the record stands for a direct git (on Windows a record without it proves nothing)
    fs.writeFileSync(rf, JSON.stringify(rec));
    const next = await save(repo, priv, "next");
    expect(next.ok).toBe(false);
    expect(next.ok ? "" : next.reason).toMatch(/index\.lock/);
    expect(fs.existsSync(path.join(gd, "index.lock"))).toBe(true);
  });
});
