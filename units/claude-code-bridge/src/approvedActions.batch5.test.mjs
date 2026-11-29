// @vitest-environment node
// Approved actions (0.4.2, fix round 2, batch 5): the nonce is in the hash (M8), "could not connect" is said plainly (M11), the ship key is a real OpenSSH key
// that stays the same key (5d), only a pairing that may approve may ask and the owner may cancel (5e), and the ship folder, an empty SHIP_ORIGIN and the
// build-time ship origin (5f).
// LABELS: MOCK = fake gh, gate, /version and a made-up key file (random bytes at run time; no literal here is secret-shaped; nothing leaves this computer).
// REAL = the real file system on a temp state folder, and (only where the program exists) the real `ssh-keygen`. The gh error words used for "could not connect"
// (stderr text of a network failure) are a GUESS: not measured on real GitHub. Nothing here asserts a POSIX mode bit; link tests skip where links cannot be made.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as A from "./approvedActions.ts";
import { plainFileCheck } from "./settingGrants.ts";
import { removeTestDir } from "./testTeardown.mjs";
import { makeOpenSshKey, KEY_BEGIN, KEY_END } from "./shipKeyFixture.mjs";
import { BRIDGE_SOURCE, injectBridge } from "../bridge/vite-plugin.mjs";

const LIVE = "a".repeat(40);
const TARGET = "b".repeat(40);
const OWNER = "1".repeat(64);
const OTHER_OWNER = "2".repeat(64);
const SHIP_ORIGIN = "https://gilb.com";
const SESSION = { projectId: "p1", sessionId: "turn-1", owner: OWNER, pairingOrigin: SHIP_ORIGIN };
const who = () => ({ pairingOrigin: SHIP_ORIGIN, owner: OWNER });
const PR_OK = { number: 7, title: "Fix a thing", mergedBy: "kai", merged: true, review: "approved" };

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "approved-b5-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });
const stateOf = () => path.join(root(), "state");
const keyOf = (state = stateOf()) => path.join(state, "ship", A.SHIP_KEY_NAME);
/** Writes a key file with the given text (default: a fresh made-up OpenSSH key). Returns its fingerprint when it is one. */
function putKeyText(text, state = stateOf()) {
  fs.mkdirSync(path.join(state, "ship"), { recursive: true });
  fs.writeFileSync(keyOf(state), text, { mode: 0o600 });
  fs.chmodSync(keyOf(state), 0o600);
}
function putKey(state = stateOf()) { const k = makeOpenSshKey(); putKeyText(k.text, state); return k; }
function mockDeps(over = {}) {
  const d = {
    isMock: true, runs: [],
    async fetchVersion() { return LIVE; },
    async onMain() { return true; },
    async range(live, head) { return { relation: "ahead", prs: [PR_OK], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; },
    async ci() { return "success"; },
    async changelogDryRun() { return { available: true, uncovered: [] }; },
    async run(argv, _env, onLine) { d.runs.push(argv); onLine("ok"); return d.exit ?? 0; },
    async gather() { return { pr: 1 }; },
    ...over,
  };
  return d;
}
function mkBook(deps, o = {}) {
  const lines = [];
  const book = A.createActionBook({ stateDir: stateOf(), fileCheck: plainFileCheck, deps, sshPath: "/usr/bin/ssh", shipOrigin: SHIP_ORIGIN, shipProjects: ["p1"], log: (l) => lines.push(l), ...o });
  return { book, lines };
}
async function ask(deps, o = {}, session = SESSION, sha = TARGET) {
  const { book, lines } = mkBook(deps, o);
  const r = book.request("ship.backend", { sha }, session, `call-${Math.random()}`);
  if (!r.ok) return { book, lines, r };
  await book.settled(r.requestId);
  return { book, lines, r, id: r.requestId, card: book.cards(session.owner)[0]?.card, status: book.status(r.requestId, session.owner) };
}

describe("5a (M8): the nonce is part of the hash (MOCK)", () => {
  const fixed = { now: () => new Date("2026-11-28T12:00:00Z"), newId: () => "3".repeat(24) };
  // Spec: M8 — same request, two nonces: two different hashes; control: the same nonce gives the same hash (so the difference IS the nonce).
  it("the same request with two nonces has two different hashes; with the same nonce, the same hash", async () => {
    putKey();
    const h = async (nonce) => (await ask(mockDeps(), { ...fixed, newNonce: () => nonce })).card.hash;
    const [a, b, a2] = [await h("n".repeat(64)), await h("m".repeat(64)), await h("n".repeat(64))];
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(a2).toBe(a);
  });
  // Spec: M8 — replaying an old nonce (the hash of an earlier request for the same SHA) is refused: it does not approve the new request.
  it("the hash of an earlier request (an old nonce) does not approve a new request for the same SHA", async () => {
    putKey();
    const deps = mockDeps();
    const { book } = mkBook(deps, { ...fixed, newNonce: (() => { let n = 0; return () => String(++n).repeat(64).slice(0, 64); })() });
    const r1 = book.request("ship.backend", { sha: TARGET }, SESSION, "c1");
    await book.settled(r1.requestId);
    const old = book.cards(OWNER)[0].card.hash;
    expect(book.decline(r1.requestId, OWNER)).toBe(true);
    const r2 = book.request("ship.backend", { sha: TARGET }, SESSION, "c2");
    await book.settled(r2.requestId);
    const fresh = book.cards(OWNER).find((c) => c.card.requestId === r2.requestId).card.hash;
    expect(fresh).not.toBe(old);
    expect(await book.approve(r2.requestId, old, who())).toMatchObject({ ok: false, status: 409 });
    expect(deps.runs).toEqual([]);
    expect((await book.approve(r2.requestId, fresh, who())).ok).toBe(true);
    await book.settled(r2.requestId);
    expect(deps.runs).toHaveLength(1);
  });
});

describe("5b (M11): could not connect is said plainly and nothing ships", () => {
  // Spec: M11 — ssh exit 255 (the gate cannot be reached): couldNotConnect, a Tailscale hint, no change-log chain, one attempt, never retried.
  it("the gate unreachable (ssh exit 255) is a couldNotConnect result, not a ship failure (MOCK)", async () => {
    putKey();
    const deps = mockDeps({ isMock: false }); deps.exit = 255;
    const { book, id, card } = await ask(deps);
    await book.approve(id, card.hash, who());
    await book.settled(id);
    expect(book.status(id, OWNER).result).toMatchObject({ exit: 255, couldNotConnect: true, exitMeaning: "could not connect (is Tailscale on?)", verdict: "UNPROVEN", gatherPr: null });
    expect(deps.runs).toHaveLength(1);
  });
  // Spec: M11 — GitHub unreachable at the request: a clear refusal flagged couldNotConnect, no card, no ship.
  it("GitHub unreachable at the request is refused with couldNotConnect and no card (MOCK)", async () => {
    putKey();
    const deps = mockDeps({ async onMain() { throw new A.CouldNotConnect("gh could not reach GitHub"); } });
    const { book, status } = await ask(deps);
    expect(status.status).toBe("refused");
    expect(status.couldNotConnect).toBe(true);
    expect(status.reason).toMatch(/Could not reach GitHub or the server.*Nothing was shipped/);
    expect(book.cards(OWNER)).toEqual([]);
    expect(deps.runs).toEqual([]);
  });
  // Spec: M11 — GitHub unreachable at the click (after a good card): refused, flagged, nothing runs, and a new request is needed.
  it("GitHub unreachable at the approval is refused with couldNotConnect and no ship (MOCK)", async () => {
    putKey();
    let n = 0;
    const deps = mockDeps({ async onMain() { if (++n > 1) throw new A.CouldNotConnect("gh could not reach GitHub"); return true; } });
    const { book, id, card } = await ask(deps);
    expect(await book.approve(id, card.hash, who())).toMatchObject({ ok: false, status: 409 });
    expect(book.status(id, OWNER)).toMatchObject({ status: "refused", couldNotConnect: true });
    expect(deps.runs).toEqual([]);
  });
  // Spec: M11 — the real gh runner turns "gh is not installed", a timeout and a network error into CouldNotConnect (the stderr words are a GUESS); another error stays itself.
  it("realShipDeps raises CouldNotConnect for a missing gh, a timeout and a network error, and not for an ordinary error (MOCK gh)", async () => {
    const depsFor = (err, stderr = "") => A.realShipDeps({ repo: "o/r", versionUrl: "x", ghPath: "gh", sshExec: (_f, _a, _o, cb) => cb(err, "", stderr), spawnImpl: () => { throw new Error("no spawn"); } });
    await expect(depsFor(Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" })).onMain(TARGET)).rejects.toBeInstanceOf(A.CouldNotConnect);
    await expect(depsFor(Object.assign(new Error("timed out"), { killed: true })).onMain(TARGET)).rejects.toBeInstanceOf(A.CouldNotConnect);
    await expect(depsFor(new Error("exit 1"), "error connecting to api.github.com").onMain(TARGET)).rejects.toBeInstanceOf(A.CouldNotConnect);
    const plain = await depsFor(new Error("HTTP 422"), "Validation Failed").onMain(TARGET).catch((e) => e);
    expect(plain).not.toBeInstanceOf(A.CouldNotConnect);
    expect(plain.message).toBe("HTTP 422");
  });
});

describe("5d: the key is a real OpenSSH private key, and it stays the same key", () => {
  const hasKeygen = spawnSync("ssh-keygen", ["-?"], { encoding: "utf8" }).error?.code !== "ENOENT";
  // Spec: 5d — a structural parse, the same on every platform (hand-built structure): the fingerprint is what ssh-keygen -l prints.
  it("parseOpenSshKey: a valid key gives its SHA256 fingerprint; empty, text, a wrong magic, a truncated body, a passphrase key and two keys are each refused (MOCK)", () => {
    const k = makeOpenSshKey();
    expect(A.parseOpenSshKey(Buffer.from(k.text))).toEqual({ ok: true, fingerprint: k.fingerprint });
    expect(A.parseOpenSshKey(Buffer.from(k.text.replace(/\n/g, "\r\n")))).toEqual({ ok: true, fingerprint: k.fingerprint }); // a Windows checkout
    expect(A.parseOpenSshKey(Buffer.alloc(0))).toEqual({ ok: false, reason: "empty" });
    expect(A.parseOpenSshKey(Buffer.from("not a key at all"))).toEqual({ ok: false, reason: "not-openssh-key" });
    expect(A.parseOpenSshKey(Buffer.from(`${KEY_BEGIN}\n${Buffer.from("openssh-key-v2\0xxxxxxxxxxxxxxxxxxxx").toString("base64")}\n${KEY_END}\n`))).toEqual({ ok: false, reason: "not-openssh-key" });
    const lines = k.text.trim().split("\n");
    expect(A.parseOpenSshKey(Buffer.from([lines[0], lines[1].slice(0, 40), lines.at(-1)].join("\n")))).toMatchObject({ ok: false });
    expect(A.parseOpenSshKey(Buffer.from(makeOpenSshKey({ cipher: "aes256-ctr" }).text))).toEqual({ ok: false, reason: "encrypted" });
    expect(A.parseOpenSshKey(Buffer.from(makeOpenSshKey({ count: 2 }).text))).toEqual({ ok: false, reason: "not-one-key" });
    expect(A.parseOpenSshKey(Buffer.from(KEY_BEGIN + "\n" + KEY_END))).toMatchObject({ ok: false }); // armor with no body
  });
  // Spec: 5d — REAL ssh-keygen (only where it exists): the parse of a key it wrote gives the fingerprint it prints for the public half.
  it.skipIf(!hasKeygen)("REAL ssh-keygen: our fingerprint equals `ssh-keygen -l` for a key it generated", () => {
    const f = path.join(root(), "k");
    const g = spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", f], { encoding: "utf8" });
    expect(g.status, g.stderr).toBe(0);
    const printed = spawnSync("ssh-keygen", ["-l", "-f", `${f}.pub`], { encoding: "utf8" }).stdout.split(/\s+/)[1];
    expect(A.parseOpenSshKey(fs.readFileSync(f))).toEqual({ ok: true, fingerprint: printed });
  });
  // Spec: 5d — an empty key file, and a file that is not an OpenSSH private key, are refused with the one sentence; the reason is logged, the bytes never.
  it("an empty key file, a non-key file and a passphrase key are refused with CANNOT_SHIP; nothing runs (REAL files, MOCK shipper)", async () => {
    for (const [text, why] of [["", "empty"], ["NOT-A-KEY-BYTES-DO-NOT-LOG", "not-openssh-key"], [makeOpenSshKey({ cipher: "aes256-ctr" }).text, "encrypted"]]) {
      putKeyText(text);
      const deps = mockDeps();
      const { book, lines, r } = await ask(deps);
      expect(r, why).toMatchObject({ ok: false, reason: A.CANNOT_SHIP });
      expect(lines.join("\n")).toContain(why);
      expect(lines.join("\n")).not.toContain("NOT-A-KEY-BYTES");
      expect(book.canShip()).toBe(false);
      expect(deps.runs).toEqual([]);
      await removeTestDir(tmp); tmp = undefined;
    }
  });
  // Spec: 5d — the FIRST valid key is pinned (a plain file in <state>/ship); a different valid key is refused with how to re-pin; the same key is fine; the person re-pins by deleting the pin; it never re-pins itself.
  it("the first valid key is pinned; a different key is refused (never auto re-pinned); deleting the pin accepts the new key (REAL files)", async () => {
    const first = putKey();
    const pin = A.pinPath(stateOf());
    const { book, lines, r } = await ask(mockDeps());
    expect(r.ok).toBe(true);
    expect(fs.readFileSync(pin, "utf8").trim()).toBe(first.fingerprint);
    expect(fs.readdirSync(path.dirname(pin)).filter((n) => n.endsWith(".tmp"))).toEqual([]); // the atomic write left no temp file
    const second = makeOpenSshKey();
    putKeyText(second.text); // a DIFFERENT valid key in the same place
    expect(book.canShip()).toBe(false);
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toMatch(/different key.*delete .*pinned-fingerprint/);
    const deps = mockDeps();
    const asked = mkBook(deps).book.request("ship.backend", { sha: TARGET }, SESSION, "c");
    expect(asked).toMatchObject({ ok: false, reason: A.CANNOT_SHIP });
    expect(fs.readFileSync(pin, "utf8").trim()).toBe(first.fingerprint); // still the first: it did not re-pin
    expect(deps.runs).toEqual([]);
    putKeyText(first.text); // the first key back: fine again
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toBe("");
    putKeyText(second.text);
    fs.rmSync(pin); // the person re-pins on purpose
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toBe("");
    expect(fs.readFileSync(pin, "utf8").trim()).toBe(second.fingerprint);
  });
  // Spec: 5d — a pin that cannot be trusted (garbage, or a folder) refuses (fail closed); it is never silently replaced.
  it("a garbled pin file, or a folder in its place, refuses and is left alone", () => {
    const k = putKey();
    fs.writeFileSync(A.pinPath(stateOf()), "SHA256:something-else\n", { mode: 0o600 });
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toMatch(/different key/);
    fs.rmSync(A.pinPath(stateOf()));
    fs.mkdirSync(A.pinPath(stateOf()));
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toMatch(/pin-unusable/);
    expect(fs.statSync(A.pinPath(stateOf())).isDirectory()).toBe(true);
    expect(k.fingerprint).toMatch(/^SHA256:/);
  });
});

describe("5e: only a pairing that may approve may ask; the owner may cancel (MOCK)", () => {
  // Spec: 5e — a pairing that cannot approve (wrong origin, no origin, a relay window) is refused at the request; the owner's request goes through (it did not lose the slot).
  it("a pairing that cannot approve is refused; the owner's request goes through and can be approved", async () => {
    putKey();
    const deps = mockDeps();
    const { book, lines } = mkBook(deps);
    for (const pairingOrigin of ["http://127.0.0.1:5173", "https://gilb.com.evil.test", null, ""]) {
      const r = book.request("ship.backend", { sha: TARGET }, { ...SESSION, owner: OTHER_OWNER, pairingOrigin }, "bad");
      expect(r, String(pairingOrigin)).toMatchObject({ ok: false, reason: "this pairing may not approve a ship, so it may not ask for one." });
    }
    expect(lines.join("\n")).toMatch(/may not ask for a ship/);
    expect(book.cards(OTHER_OWNER)).toEqual([]);
    const mine = book.request("ship.backend", { sha: TARGET }, SESSION, "mine");
    expect(mine.ok).toBe(true); // "another request of this kind is already waiting" did not happen: the refused ones held nothing
    await book.settled(mine.requestId);
    const card = book.cards(OWNER)[0].card;
    expect((await book.approve(mine.requestId, card.hash, who())).ok).toBe(true);
    await book.settled(mine.requestId);
    expect(deps.runs).toHaveLength(1);
  });
  // Spec: 5e — the owner (and only the owner) may cancel a live request, also while its checks are still running; a cancelled request is not revived by the checks.
  it("the owner may cancel a request while it is checked; another pairing may not; the late checks do not revive it", async () => {
    putKey();
    let release;
    const gate = new Promise((r) => (release = r));
    const deps = mockDeps({ async ci() { await gate; return "success"; } });
    const { book } = mkBook(deps);
    const r = book.request("ship.backend", { sha: TARGET }, SESSION, "c");
    expect(book.status(r.requestId, OWNER).status).toBe("checking");
    expect(book.decline(r.requestId, OTHER_OWNER)).toBe(false);
    expect(book.decline(r.requestId, OWNER)).toBe(true);
    release();
    await book.settled(r.requestId);
    expect(book.status(r.requestId, OWNER).status).toBe("declined");
    expect(book.cards(OWNER)).toEqual([]);
    expect(book.request("ship.backend", { sha: TARGET }, SESSION, "c2").ok).toBe(true); // the slot is free again
    expect(deps.runs).toEqual([]);
  });
});

describe("5f: the ship folder, the state folder and SHIP_ORIGIN", () => {
  /** Makes `link` lead to `target`; a junction on Windows (no privilege needed), a symlink elsewhere. Returns false where links cannot be made. */
  const link = (target, at) => { try { fs.symlinkSync(target, at, "junction"); return true; } catch { return false; } };
  // Spec: 5f — a ship folder that is a link (symlink, or a junction on Windows) is refused, even though the key inside is perfectly good.
  it("a symlinked or junctioned <state>/ship folder is refused with the one sentence, and its key is not used (REAL links)", async () => {
    putKey();
    const real = path.join(root(), "elsewhere");
    fs.renameSync(path.join(stateOf(), "ship"), real);
    if (!link(real, path.join(stateOf(), "ship"))) return; // links cannot be made here (a locked-down Windows user): nothing to test
    const deps = mockDeps();
    const { book, lines, r } = await ask(deps);
    expect(r).toMatchObject({ ok: false, reason: A.CANNOT_SHIP });
    expect(lines.join("\n")).toContain("ship-folder-link");
    expect(book.canShip()).toBe(false);
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toBe("ship-folder-link");
    expect(deps.runs).toEqual([]);
  });
  // Spec: 5f — the real path of the ship folder must be exactly <real state>/ship: a LINKED STATE FOLDER (the path the book was given leads elsewhere) is caught by the comparison too.
  it("a state folder reached through a link whose ship folder is real still compares equal to its own real path (control), and a ship folder that is a file is refused", () => {
    putKey();
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toBe("");
    const viaLink = path.join(root(), "state-link");
    if (link(stateOf(), viaLink)) expect(A.shipKeyProblem(viaLink, plainFileCheck)).toBe(""); // the folder's own real path is state/ship either way: no false alarm
    fs.rmSync(path.join(stateOf(), "ship"), { recursive: true });
    fs.writeFileSync(path.join(stateOf(), "ship"), "x");
    expect(A.shipKeyProblem(stateOf(), plainFileCheck)).toBe("ship-folder-not-a-folder");
  });
  // Spec: 5f — the state-folder rule is part of the book (the core ship function): a library caller that hands in a state problem is refused at the request, the approval and the tool list.
  it("a state folder the caller says is unsafe refuses the request, the approval and canShip (the core, not only the CLI) (MOCK)", async () => {
    putKey();
    let why = "";
    const deps = mockDeps();
    const { book, id, card } = await ask(deps, { stateProblem: () => why }); // the callback is read afresh each time
    expect(card).toBeDefined();
    why = "The state folder is inside the code folder, where a code turn can change it.";
    expect(book.canShip()).toBe(false);
    expect(await book.approve(id, card.hash, who())).toMatchObject({ ok: false, status: 403, error: A.CANNOT_SHIP });
    const { book: b2, lines: l2 } = mkBook(deps, { stateProblem: () => why });
    expect(b2.request("ship.backend", { sha: TARGET }, SESSION, "x")).toMatchObject({ ok: false, reason: A.CANNOT_SHIP });
    expect(l2.join("\n")).toContain("inside the code folder");
    expect(deps.runs).toEqual([]);
  });
  // Spec: 5f — an empty SHIP_ORIGIN fails closed at run time: no request, no approval, nothing listed (REAL: the unit's own default is empty).
  it("an empty ship origin refuses the request and the approval and lists nothing (fails closed) (MOCK)", async () => {
    putKey();
    const deps = mockDeps();
    const { book, lines, r } = await ask(deps, { shipOrigin: "" });
    expect(r).toMatchObject({ ok: false, reason: A.CANNOT_SHIP });
    expect(book.canShip()).toBe(false);
    expect(lines.join("\n")).toMatch(/SHIP_ORIGIN is empty/);
    expect(await book.approve("0".repeat(24), "0".repeat(64), { pairingOrigin: "", owner: OWNER })).toMatchObject({ ok: false, status: 403 });
    expect(deps.runs).toEqual([]);
  });
  // Spec: 5f — the build step can write the ship origin (the host passes it, as it passes the update origin); a bad value is refused; absent leaves the line empty (fail closed).
  it("injectBridge writes shipOrigin into the SHIP_ORIGIN line once, refuses a bad origin, and leaves it empty when absent", () => {
    const src = fs.readFileSync(BRIDGE_SOURCE, "utf8");
    expect(src.match(/^export const SHIP_ORIGIN = "";$/gm)).toHaveLength(1);
    const out = injectBridge(src, { allowedOrigins: [], shipOrigin: "https://app.example.test" });
    expect(out.match(/^export const SHIP_ORIGIN = "https:\/\/app\.example\.test";$/gm)).toHaveLength(1);
    expect(out.match(/^export const SHIP_ORIGIN = "";$/gm)).toBeNull();
    expect(injectBridge(src, { allowedOrigins: [] })).toContain('export const SHIP_ORIGIN = "";');
    for (const bad of ["http://app.example.test", "https://app.example.test/path", "app.example.test", "https://app.example.test/"]) expect(() => injectBridge(src, { allowedOrigins: [], shipOrigin: bad }), bad).toThrow(/shipOrigin/);
  });
});
