// @vitest-environment node
// GitHubSync Step 1, P.Turn.NoDelay: the save hashes only the objects a commit newly reaches when its parent is the bridge's verified tip, and checks everything otherwise.
// Spec: P.Turn.NoDelay (a one-file save in a 5 000-file project <= 2 s at p95) with P.Rel.NoCorruption / D4c (every object a commit newly reaches is hashed before the commit is
// written; a refusal changes nothing). The probes here plant a bad byte in an UNCHANGED old object: the incremental path does not look at it (that is what makes it fast), a full check does.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { spawnSync } from "node:child_process";
import { saveTurnToGit, readVerifiedTip, rehashNow } from "../bridge/bridge.mjs";
import { commitCount, plainGit } from "./gitTestKit.mjs";

const temps = [];
afterEach(() => {
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true });
});
const mk = (p) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  temps.push(d);
  return d;
};
const setup = () => {
  const proj = mk("bridge-vtip-proj-");
  const priv = mk("bridge-vtip-priv-");
  const gitDir = path.join(proj, ".git");
  const tipFile = path.join(priv, "verified", `${crypto.createHash("sha256").update(gitDir).digest("hex").slice(0, 32)}.json`);
  let n = 0;
  const save = (extra = {}) => saveTurnToGit({ folder: proj, summary: "s", turnId: `t${++n}`, env: process.env, privateDir: priv, rehash: false, ...extra });
  /** The re-hash is queued with an idle wait that never ends by itself; the test starts it (rehashNow) when it wants it. */
  const saveIdle = (extra = {}) => save({ rehash: true, rehashIdleMs: 1e9, ...extra });
  const w = (rel, c) => fs.writeFileSync(path.join(proj, rel), c);
  return { proj, priv, gitDir, tipFile, save, saveIdle, w };
};
/** Replaces a loose object's bytes by another valid object, so the file no longer hashes to its name. */
const tamper = (gitDir, id) => {
  const f = path.join(gitDir, "objects", id.slice(0, 2), id.slice(2));
  fs.chmodSync(f, 0o666);
  fs.writeFileSync(f, deflateSync(Buffer.from("blob 6\0forged")));
  return f;
};
const blobId = (proj, rel) => plainGit(proj, ["hash-object", rel]).trim();
const hashesBack = (file, id) => {
  try {
    const raw = inflateSync(fs.readFileSync(file));
    return crypto.createHash("sha1").update(raw).digest("hex") === id;
  } catch {
    return false;
  }
};

/** Two files saved, the first save's tip kept; a.txt's blob is then forged in place. */
const forged = async () => {
  const t = setup();
  t.w("a.txt", "alpha\n");
  t.w("b.txt", "beta\n");
  const r1 = await t.save();
  expect(r1.ok && r1.commit).toBeTruthy();
  expect(readVerifiedTip(t.tipFile)).toBe(r1.commit);
  const f = tamper(t.gitDir, blobId(t.proj, "a.txt"));
  t.w("c.txt", "gamma\n");
  return { ...t, r1, forgedFile: f, aId: blobId(t.proj, "a.txt") };
};

describe("P.Turn.NoDelay: verified tip", () => {
  it("control (known answer): the parent is the verified tip, so an old object the new commit does not touch is not hashed, and the tip moves to the new commit", async () => {
    // Spec: P.Turn.NoDelay. Proves the probe works: with the tip in place the forged old blob is left alone (no heal), so a full check really is the only thing that sees it.
    const t = await forged();
    const r2 = await t.save();
    expect(r2.ok && r2.commit).toBeTruthy();
    expect(r2.healed).toBeUndefined();
    expect(hashesBack(t.forgedFile, t.aId)).toBe(false);
    expect(readVerifiedTip(t.tipFile)).toBe(r2.commit);
  });

  it("a parent that is not the verified tip gets a full check (the forged old blob is found and healed)", async () => {
    // Spec: P.Turn.NoDelay + D4c: HEAD moved outside the bridge, so parent != tip and everything is hashed.
    const t = await forged();
    plainGit(t.proj, ["-c", "user.name=p", "-c", "user.email=p@example.test", "commit", "-q", "--allow-empty", "-m", "outside"]);
    const r2 = await t.save();
    expect(r2.ok).toBe(true);
    expect(r2.healed?.length).toBeGreaterThan(0);
    expect(hashesBack(t.forgedFile, t.aId)).toBe(true);
  });

  it("a cleared tip gets a full check", async () => {
    // Spec: P.Turn.NoDelay + D4c: no record of a verified commit, so everything is hashed.
    const t = await forged();
    fs.rmSync(t.tipFile);
    const r2 = await t.save();
    expect(r2.ok).toBe(true);
    expect(r2.healed?.length).toBeGreaterThan(0);
    expect(hashesBack(t.forgedFile, t.aId)).toBe(true);
  });

  it("a background re-hash that finds a forged object clears the tip, so the next save checks everything", async () => {
    // Spec: P.Turn.NoDelay + P.Rel.NoCorruption: the at-rest re-hash of the saved commit runs while idle; a failure forces the full check on the next save.
    const t = setup();
    t.w("a.txt", "alpha\n");
    t.w("b.txt", "beta\n");
    const r1 = await t.saveIdle();
    expect(r1.ok && r1.commit).toBeTruthy();
    expect(readVerifiedTip(t.tipFile)).toBe(r1.commit);
    const f = tamper(t.gitDir, blobId(t.proj, "a.txt"));
    await rehashNow(t.gitDir);
    expect(readVerifiedTip(t.tipFile)).toBeNull();
    t.w("c.txt", "gamma\n");
    const r2 = await t.save();
    expect(r2.ok).toBe(true);
    expect(r2.healed?.length).toBeGreaterThan(0);
    expect(hashesBack(f, blobId(t.proj, "a.txt"))).toBe(true);
  });

  it("a background re-hash that finds nothing wrong leaves the tip", async () => {
    // Spec: P.Turn.NoDelay: the re-hash of an intact commit changes nothing (a known answer for the test above).
    const t = setup();
    t.w("a.txt", "alpha\n");
    const r1 = await t.saveIdle();
    await rehashNow(t.gitDir);
    expect(readVerifiedTip(t.tipFile)).toBe(r1.commit);
  });

  it("a new blob whose bytes are forged before the check: no commit is written for it and the tip is cleared", async () => {
    // Spec: P.Turn.NoDelay + D4c: every object a commit newly reaches is hashed first. The new blob in the save's quarantine is replaced just before the reach is listed.
    const t = setup();
    t.w("a.txt", "alpha\n");
    const r1 = await t.save();
    expect(r1.ok).toBe(true);
    expect(readVerifiedTip(t.tipFile), "the incremental path is the one under test: parent is the tip").toBe(r1.commit);
    const before = commitCount(t.proj);
    const headBefore = plainGit(t.proj, ["rev-parse", "HEAD"]).trim();
    t.w("n.txt", "brand new\n");
    const id = blobId(t.proj, "n.txt");
    let planted = false;
    const r2 = await t.save({
      onGitRun: (args) => {
        if (args[0] !== "rev-list" || planted) return;
        planted = true;
        const q = fs.readdirSync(t.gitDir).find((x) => x.startsWith("gilb-bridge-q-"));
        const f = path.join(t.gitDir, q, id.slice(0, 2), id.slice(2));
        expect(fs.existsSync(f)).toBe(true);
        fs.chmodSync(f, 0o666);
        fs.writeFileSync(f, deflateSync(Buffer.from("blob 6\0forged")));
      },
    });
    expect(planted).toBe(true);
    expect(r2.ok, "refused, not repaired").toBe(false);
    expect(commitCount(t.proj)).toBe(before);
    expect(plainGit(t.proj, ["rev-parse", "HEAD"]).trim()).toBe(headBefore);
    expect(readVerifiedTip(t.tipFile)).toBeNull();
    const real = path.join(t.gitDir, "objects", id.slice(0, 2), id.slice(2));
    // The bridge may have written the true blob while it looked for a good copy; the forged bytes must not be in the repo under that name.
    if (fs.existsSync(real)) expect(hashesBack(real, id), "no forged bytes in the repo").toBe(true);
  });

  it.skipIf(process.platform === "win32")("a named pipe where an object should be: the idle re-hash opens nothing (no hang) and clears the tip", async () => {
    // Spec: P.Turn.NoDelay + D4c: the background job never reads a file the save's sweep would refuse; a pipe opened by a git would block forever.
    const t = setup();
    t.w("a.txt", "alpha\n");
    const r1 = await t.saveIdle();
    expect(r1.ok).toBe(true);
    const f = path.join(t.gitDir, "objects", blobId(t.proj, "a.txt").slice(0, 2), blobId(t.proj, "a.txt").slice(2));
    fs.rmSync(f, { force: true });
    expect(spawnSync("mkfifo", [f]).status).toBe(0);
    await rehashNow(t.gitDir);
    expect(readVerifiedTip(t.tipFile)).toBeNull();
    expect(fs.lstatSync(f).isFIFO(), "left as it was").toBe(true);
  }, 15_000);

  it("a hard-linked loose object at rest: the idle re-hash changes nothing (same inode, link count 2) and clears the tip", async () => {
    // Spec: P.Turn.NoDelay + D4c (B, B-prime): a re-hash never re-owns, rewrites or reads a linked object; the next save's sweep decides.
    const t = setup();
    t.w("a.txt", "alpha\n");
    const r1 = await t.saveIdle();
    expect(r1.ok).toBe(true);
    const id = blobId(t.proj, "a.txt");
    const f = path.join(t.gitDir, "objects", id.slice(0, 2), id.slice(2));
    const outside = path.join(mk("bridge-vtip-out-"), "copy");
    fs.linkSync(f, outside);
    const ino = fs.lstatSync(f).ino;
    expect(fs.lstatSync(f).nlink).toBe(2);
    await rehashNow(t.gitDir);
    expect(readVerifiedTip(t.tipFile)).toBeNull();
    expect(fs.lstatSync(f).ino).toBe(ino);
    expect(fs.lstatSync(f).nlink).toBe(2);
  });
});
