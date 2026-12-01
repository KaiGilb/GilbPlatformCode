// @vitest-environment node
// GitHubSync Step 1, D4b (Agent.Tester, D4 verify): git trusts an object file at the right path. An object the PARENT already holds
// (the blob of an unchanged file) replaced by a symlink or hard link to foreign bytes must never be carried into a new commit; and a
// pack entry whose content does not hash to its id must not be either.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { saveTurnToGit, rehashNow } from "../bridge/bridge.mjs";
import { fsckOk, plainGit } from "./gitTestKit.mjs";

/**
 * Whether this account can make a symbolic link. On Windows that needs Developer Mode or an elevated account; the CI runners are elevated, so these tests run there.
 * A test that needs a symlink is skipped ONLY when making one fails with EPERM (then it says why in the test name's skip reason); any other error lets it run and fail.
 */
const symlinkProbe = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-d4b-probe-"));
  try {
    fs.symlinkSync(d, path.join(d, "l"));
    return "ok";
  } catch (e) {
    return e?.code === "EPERM" ? "EPERM" : `other:${e?.code}`;
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
})();
const skipSymlink = symlinkProbe === "EPERM"; // skipped only for EPERM: "this account is not allowed to create symbolic links"
const temps = [];
afterEach(() => {
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true });
});
const gitIn = (cwd, args, input) => execFileSync("git", ["-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", ...args], { cwd, input, encoding: input === undefined ? "utf8" : undefined, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" } });

/** A saved repo with a.txt; the path of a.txt's blob (the parent holds it), and a place outside. */
// Spec: P.Turn.NoDelay (verified tip) with D4c: the save after a verified save hashes only what it newly reaches; the idle re-hash hashes the rest and clears the tip when it finds a bad object.
// A test that changes an OLD object between two saves passes `{ idle: true }`: the first save queues the re-hash, and the test runs it (rehashNow) just before the next save, as the bridge does between turns.
async function primed({ idle = false } = {}) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-git-d4b-")));
  temps.push(d);
  const proj = path.join(d, "proj");
  const out = path.join(d, "outside");
  fs.mkdirSync(proj);
  fs.mkdirSync(out);
  const priv = path.join(d, "priv");
  fs.writeFileSync(path.join(proj, "a.txt"), "a\n");
  const r = await saveTurnToGit({ folder: proj, summary: "first", turnId: "t1", env: process.env, privateDir: priv, ...(idle ? { rehash: true, rehashIdleMs: 1e9 } : {}) });
  expect(r.ok && r.commit).toBeTruthy();
  const aId = plainGit(proj, ["rev-parse", "HEAD:a.txt"]).trim();
  return { d, proj, out, priv, aId, aPath: path.join(proj, ".git", "objects", aId.slice(0, 2), aId.slice(2)), tip: plainGit(proj, ["rev-parse", "HEAD"]).trim() };
}
function foreignObject(t) {
  const other = path.join(t.d, "otherrepo");
  fs.mkdirSync(other);
  gitIn(other, ["init", "-q", "--template="]);
  const fid = String(gitIn(other, ["hash-object", "-w", "--stdin"], "FOREIGN SECRET CONTENT\n")).trim();
  const copy = path.join(t.out, "foreign-obj");
  fs.copyFileSync(path.join(other, ".git", "objects", fid.slice(0, 2), fid.slice(2)), copy);
  return copy;
}
function plainOutside(t) {
  const p = path.join(t.out, "victim");
  fs.writeFileSync(p, "VICTIM\n");
  return p;
}
const outsideBytes = (t) => fs.readdirSync(t.out).map((n) => `${n}:${crypto.createHash("sha1").update(fs.readFileSync(path.join(t.out, n))).digest("hex")}`).join(",");

/** Proof that `a` and `b` are one file (a hard link): the same device and file number, a link count of 2 or more, the same bytes. */
const expectHardLinked = (a, b) => {
  const x = fs.lstatSync(a, { bigint: true });
  const y = fs.lstatSync(b, { bigint: true });
  expect(x.isFile() && x.ino === y.ino && x.dev === y.dev, `${a} and ${b} are one file`).toBe(true);
  expect(x.nlink >= 2n, `link count ${x.nlink}`).toBe(true);
  expect(fs.readFileSync(a).equals(fs.readFileSync(b))).toBe(true);
};
/** Proof that `p` is a symbolic link that leads to the file `target`. */
const expectSymlinkTo = (p, target) => {
  expect(fs.lstatSync(p).isSymbolicLink()).toBe(true);
  expect(fs.realpathSync.native(p)).toBe(fs.realpathSync.native(target));
};
const allObjectBytes = (proj) => String(execFileSync("git", ["cat-file", "--batch-all-objects", "--batch"], { cwd: proj, encoding: "latin1", maxBuffer: 1 << 26, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" } }));

/** True when the two names are one file (the same device and file number). */
const sharesInode = (a, b) => {
  const x = fs.statSync(a, { bigint: true });
  const y = fs.statSync(b, { bigint: true });
  return x.ino === y.ino && x.dev === y.dev;
};
const gitRaw = (cwd, args) => execFileSync("git", ["-c", "gc.auto=0", "-c", "maintenance.auto=false", ...args], { cwd, maxBuffer: 1 << 26, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" } }); // a Buffer
const blobId = (bytes) => crypto.createHash("sha1").update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest("hex");
/**
 * What a heal must leave (B, the hard-link rule): the object's bytes, read with git cat-file as a Buffer, hash back to its name; the loose file itself, inflated here, hashes back
 * too; fsck is clean; the file outside the repo is byte for byte what it was before the save; and the object file no longer shares a file with it (link count 1, another inode).
 */
function expectHealedObject(t, id, outsidePath, outsideBefore) {
  const viaGit = gitRaw(t.proj, ["cat-file", "blob", id]);
  expect(blobId(viaGit), "git cat-file's bytes hash to the object's name").toBe(id);
  const loose = zlib.inflateSync(fs.readFileSync(t.aPath));
  expect(crypto.createHash("sha1").update(loose).digest("hex"), "the loose file inflates to bytes that hash to its name").toBe(id);
  expect(fsckOk(t.proj), "git fsck is clean").toBe(true);
  expect(fs.readFileSync(outsidePath).equals(outsideBefore), "the file outside the repo is byte for byte the same").toBe(true);
  expect(fs.lstatSync(t.aPath).nlink, "the object file has its own inode").toBe(1);
  expect(sharesInode(t.aPath, outsidePath), "the object file is no longer the outside file").toBe(false);
}

describe("D4b: an unchanged file's blob (held by the parent) replaced by a link to foreign bytes", () => {
  // Spec: Step 1 (automatic local commit), D4b / P.Rel.NoCorruption. What the save does with a planted object is the D4c contract (see gitSave.d4c.test.mjs, "D4c sweep" and
  // "D4c links and planted names"): the foreign bytes are never in a commit, nothing outside the repo is written, the bad name is set aside in .git/gilb-quarantine, a good copy
  // is written back from the work-tree file, and the save goes on (a heal: ok with `healed` notes). This file once expected a refusal here; D4c replaced that with the heal.
  // Each case first proves its plant is in place (the link or the bytes read back), so a plant that did not take can never pass as a refusal.
  const cases = [
    ["a symlink", "another repo's object", (t) => { const f = foreignObject(t); fs.symlinkSync(f, t.aPath); expectSymlinkTo(t.aPath, f); return f; }, !skipSymlink],
    ["a symlink", "a plain outside file", (t) => { const f = plainOutside(t); fs.symlinkSync(f, t.aPath); expectSymlinkTo(t.aPath, f); return f; }, !skipSymlink],
    ["a hard link", "another repo's object", (t) => { const f = foreignObject(t); fs.linkSync(f, t.aPath); expectHardLinked(t.aPath, f); return f; }, true],
    ["a hard link", "a plain outside file", (t) => { const f = plainOutside(t); fs.linkSync(f, t.aPath); expectHardLinked(t.aPath, f); return f; }, true],
  ];
  for (const [kind, target, plant, runs] of cases) {
    it.skipIf(!runs)(`${kind} to ${target}: healed, the foreign bytes are in no commit, nothing outside changes, the blob is written back, the next save is clean`, async () => {
      const t = await primed();
      const good = fs.readFileSync(t.aPath);
      fs.rmSync(t.aPath, { force: true });
      const foreign = plant(t);
      expect(fs.readFileSync(t.aPath).equals(good), "the plant replaced the blob's bytes").toBe(false);
      if (kind === "a hard link") expect(sharesInode(t.aPath, foreign), "known answer: before the save the object file IS the outside file").toBe(true);
      const outsideBefore = fs.readFileSync(foreign);
      const before = outsideBytes(t);
      fs.writeFileSync(path.join(t.proj, "b.txt"), "bee\n"); // only b.txt changes; a.txt is unchanged
      const r = await saveTurnToGit({ folder: t.proj, summary: "second", turnId: "t2", env: process.env, privateDir: t.priv });
      expect(r.ok, r.reason).toBe(true);
      expect(r.healed?.join(" ") ?? "").toContain(t.aId); // the heal names the object
      expect(plainGit(t.proj, ["rev-parse", "HEAD^"]).trim()).toBe(t.tip); // the branch moved once, over the healed repo
      expect(outsideBytes(t)).toBe(before); // nothing outside changed (only the planted name was set aside)
      expect(fs.existsSync(foreign)).toBe(true);
      expectHealedObject(t, t.aId, foreign, outsideBefore);
      // Healed: a.txt's blob is a plain file again with its own bytes, the repo is valid, and the foreign bytes are in no object.
      expect(fs.lstatSync(t.aPath).isFile()).toBe(true);
      expect(fs.lstatSync(t.aPath).nlink).toBe(1);
      expect(plainGit(t.proj, ["cat-file", "blob", t.aId])).toBe("a\n"); // the bytes are the blob's own (the file's compression may differ from git's)
      expect(fsckOk(t.proj)).toBe(true);
      expect(allObjectBytes(t.proj)).not.toMatch(/FOREIGN SECRET CONTENT|VICTIM/);
      expect(plainGit(t.proj, ["show", "HEAD:a.txt"])).toBe("a\n");
      expect(plainGit(t.proj, ["show", "HEAD:b.txt"])).toBe("bee\n");
      const r3 = await saveTurnToGit({ folder: t.proj, summary: "third", turnId: "t3", env: process.env, privateDir: t.priv });
      expect(r3.ok, r3.reason).toBe(true);
      expect(r3.commit).toBeNull(); // nothing left to save
      expect(fsckOk(t.proj)).toBe(true);
    });
  }

  // Spec: Step 1 (automatic local commit), D4b / P.Rel.NoCorruption: a plain file (link count 1) copied over an old object after the last save is hashed and healed like the cases above.
  it("a plain file copied over an old object (no link, link count 1) after the last save: its newer time gets it hashed, and it is healed", async () => {
    const t = await primed({ idle: true });
    const good = fs.readFileSync(t.aPath);
    const foreign = foreignObject(t);
    await new Promise((r) => setTimeout(r, 20));
    fs.rmSync(t.aPath, { force: true });
    fs.copyFileSync(foreign, t.aPath);
    expect(fs.lstatSync(t.aPath).nlink, "a plain copy, not a link").toBe(1);
    expect(fs.readFileSync(t.aPath).equals(fs.readFileSync(foreign)), "the plant is in place").toBe(true);
    expect(fs.readFileSync(t.aPath).equals(good)).toBe(false);
    const outsideBefore = fs.readFileSync(foreign);
    fs.writeFileSync(path.join(t.proj, "b.txt"), "bee\n");
    await rehashNow(path.join(t.proj, ".git"));
    const r = await saveTurnToGit({ folder: t.proj, summary: "second", turnId: "t2", env: process.env, privateDir: t.priv, rehash: true, rehashIdleMs: 1e9 });
    expect(r.ok, r.reason).toBe(true);
    expectHealedObject(t, t.aId, foreign, outsideBefore);
    expect(r.healed?.join(" ") ?? "").toMatch(/does not hash back|is missing/);
    expect(plainGit(t.proj, ["rev-parse", "HEAD^"]).trim()).toBe(t.tip);
    expect(plainGit(t.proj, ["cat-file", "blob", t.aId])).toBe("a\n");
    expect(allObjectBytes(t.proj)).not.toContain("FOREIGN SECRET CONTENT");
    expect(plainGit(t.proj, ["show", "HEAD:a.txt"])).toBe("a\n");
    expect(fsckOk(t.proj)).toBe(true);
  });
});

describe("D4b: a hard-linked object that no checked copy can replace is refused", () => {
  // Spec: Step 1 (automatic local commit), D4b / P.Rel.NoCorruption (B, the hard-link rule): a linked object's bytes are never read, reused or written through. The only good copy is made from the
  // work-tree file and hashed back to the object's name. When the work-tree file changed or is gone, no checked copy exists: the save is refused with a reason, the branch does not move,
  // the file outside the repo keeps its bytes, and the linked name is left where it is (nothing of the repo is changed). (The same plant with the file as it was is healed: see the cases above, which are the known answer.)
  const worktreeCases = [
    ["the work-tree file changed after the save", (t) => fs.writeFileSync(path.join(t.proj, "a.txt"), "a changed\n")],
    ["the work-tree file is missing", (t) => fs.rmSync(path.join(t.proj, "a.txt"))],
  ];
  const plants = [
    ["another repo's object", foreignObject],
    ["a plain outside file", plainOutside],
  ];
  for (const [why, change] of worktreeCases) {
    for (const [target, make] of plants) {
      it(`a hard link to ${target}, and ${why}: refused, the branch does not move, nothing outside changes`, async () => {
        const t = await primed();
        fs.rmSync(t.aPath, { force: true });
        const foreign = make(t);
        fs.linkSync(foreign, t.aPath);
        expectHardLinked(t.aPath, foreign);
        const outsideBefore = fs.readFileSync(foreign);
        const before = outsideBytes(t);
        change(t);
        const r = await saveTurnToGit({ folder: t.proj, summary: "second", turnId: "t2", env: process.env, privateDir: t.priv });
        expect(r.ok, "no checked copy can be made, so the save is refused").toBe(false);
        expect(r.reason).toMatch(/no good copy/);
        expect(plainGit(t.proj, ["rev-parse", "HEAD"]).trim()).toBe(t.tip);
        expect(fs.readFileSync(foreign).equals(outsideBefore)).toBe(true);
        expect(outsideBytes(t)).toBe(before);
        // Nothing in the repo was changed: the linked name is left as it is (its bytes are never read, moved or written through), so the foreign bytes reach no commit
        // only because the branch did not move. A note of it is kept in the quarantine.
        expectHardLinked(t.aPath, foreign);
        expect(fs.existsSync(path.join(t.proj, ".git", "gilb-quarantine", t.aId)), "a note of the linked file is in the quarantine").toBe(true);
        expect(r.reason).toMatch(/hard-linked/);
      });
    }
  }
});

describe("a pack entry whose content does not hash to its id is never committed (the packed-object check)", () => {
  /** Puts two blobs into a pack, then swaps their offsets in the .idx (recomputing its checksum): id X now reads Y's bytes. */
  function swappedPack(proj, xContent, yContent) {
    const x = String(gitIn(proj, ["hash-object", "-w", "--stdin"], xContent)).trim();
    const y = String(gitIn(proj, ["hash-object", "-w", "--stdin"], yContent)).trim();
    const packBase = path.join(proj, ".git", "objects", "pack", "pack");
    const name = String(gitIn(proj, ["pack-objects", "-q", packBase], `${x}\n${y}\n`)).trim();
    for (const id of [x, y]) fs.rmSync(path.join(proj, ".git", "objects", id.slice(0, 2), id.slice(2)), { force: true });
    const idxPath = `${packBase}-${name}.idx`;
    const idx = Buffer.from(fs.readFileSync(idxPath));
    expect(idx.readUInt32BE(4)).toBe(2);
    const n = idx.readUInt32BE(8 + 255 * 4);
    const hl = x.length / 2;
    const names = 8 + 256 * 4;
    const ids = Array.from({ length: n }, (_, i) => idx.subarray(names + i * hl, names + (i + 1) * hl).toString("hex"));
    const ix = ids.indexOf(x);
    const iy = ids.indexOf(y);
    const offs = names + n * hl + n * 4;
    const ox = idx.readUInt32BE(offs + ix * 4);
    idx.writeUInt32BE(idx.readUInt32BE(offs + iy * 4), offs + ix * 4);
    idx.writeUInt32BE(ox, offs + iy * 4);
    const crcs = names + n * hl;
    const cx = idx.readUInt32BE(crcs + ix * 4);
    idx.writeUInt32BE(idx.readUInt32BE(crcs + iy * 4), crcs + ix * 4);
    idx.writeUInt32BE(cx, crcs + iy * 4);
    crypto.createHash(hl === 32 ? "sha256" : "sha1").update(idx.subarray(0, idx.length - hl)).digest().copy(idx, idx.length - hl);
    fs.chmodSync(idxPath, 0o644);
    fs.writeFileSync(idxPath, idx);
    return { x, y };
  }

  // Spec: Step 1 (automatic local commit), D4b / P.Rel.NoCorruption: a pack entry that does not hash to its id is never committed over; the branch does not move.
  it("b.txt's blob is already in a pack, but its pack entry holds other bytes: refused, the branch does not move", async () => {
    const t = await primed();
    const { x } = swappedPack(t.proj, "bee\n", "FOREIGN SECRET CONTENT\n");
    expect(String(gitIn(t.proj, ["cat-file", "-p", x]))).toBe("FOREIGN SECRET CONTENT\n"); // the swap took effect
    fs.writeFileSync(path.join(t.proj, "b.txt"), "bee\n");
    const r = await saveTurnToGit({ folder: t.proj, summary: "second", turnId: "t2", env: process.env, privateDir: t.priv });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/does not hash back/);
    expect(plainGit(t.proj, ["rev-parse", "HEAD"]).trim()).toBe(t.tip);
  });
});

describe("a planted link at the path of the NEXT tree object (git refuses to write it, but leaves it)", () => {
  // Spec: Step 1 (automatic local commit), D4b / P.Rel.NoCorruption: a symlink at the name of the next tree object is set aside, never followed; nothing is saved this time, the next save commits.
  it.skipIf(skipSymlink)("the planted name is removed, nothing is saved, and the next save writes the tree and commits", async () => {
    const t = await primed();
    fs.mkdirSync(path.join(t.proj, "sub"));
    fs.writeFileSync(path.join(t.proj, "sub", "x.txt"), "x\n");
    // The id of the tree "sub" the next save will write: tree entry "100644 x.txt\0<blob id bytes>".
    const blob = plainGit(t.proj, ["hash-object", path.join("sub", "x.txt")]).trim();
    const body = Buffer.concat([Buffer.from("100644 x.txt\0"), Buffer.from(blob, "hex")]);
    const treeId = crypto.createHash("sha1").update(`tree ${body.length}\0`).update(body).digest("hex");
    const treePath = path.join(t.proj, ".git", "objects", treeId.slice(0, 2), treeId.slice(2));
    fs.mkdirSync(path.dirname(treePath), { recursive: true });
    fs.symlinkSync(plainOutside(t), treePath);
    expectSymlinkTo(treePath, path.join(t.out, "victim")); // the plant is in place
    const r = await saveTurnToGit({ folder: t.proj, summary: "second", turnId: "t2", env: process.env, privateDir: t.priv });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/a link in place of a git object/);
    expect(fs.lstatSync(treePath, { throwIfNoEntry: false })).toBeUndefined();
    expect(fs.readFileSync(path.join(t.out, "victim"), "utf8")).toBe("VICTIM\n");
    const r3 = await saveTurnToGit({ folder: t.proj, summary: "third", turnId: "t3", env: process.env, privateDir: t.priv });
    expect(r3.ok && r3.commit).toBeTruthy();
    expect(plainGit(t.proj, ["rev-parse", "HEAD:sub"]).trim()).toBe(treeId);
    expect(fsckOk(t.proj)).toBe(true);
  });
});
