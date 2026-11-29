/**
 * The bridge's own signer (0.4.3, batch 3 step S4): reads the person's update-signing key and signs ONE bridge file's canonical update text.
 *
 * WHY IT IS HERE AND NOT GilbApp's `npm run sign-bridge`: that script is the pull request's code, and it loads the vendored plugin (also the pull request's) after
 * the key is in memory. This file is the bridge's own and fixed. It never imports anything from a repository; the bytes' hash, size and version come from git objects
 * alone (signCommit.ts computeBytes: no repository code runs, no child, no checkout) and are re-computed just before the key is read (B13/B17).
 *
 * The key is read only after the checks on the FILE (lstat first: a regular file, not a link, ours, mode 0600 or tighter, a plausible size, one name), and its
 * public half must be one of the bridge's OWN pinned update keys (`updateKeys`, written into the bridge at build time, never the checkout's
 * bridge-update-keys.json). The key id comes from that match. The private key object lives only inside signBridge; it is never logged, kept or returned.
 * Not offered on Windows in this version (no mode bits to check on the key file).
 *
 * The signed text and the .sig.json fields are exactly GilbApp's scripts/sign-bridge.mjs and src/bridge.ts `updateSignedText`: seven lines joined by "\n" with no
 * trailing newline (label, origin=, version=, sha256=, size=, signedAt=, minBridge=), and `{ version, sha256, size, signedAt, [minBridge], keyId, signature }`.
 * This file imports only fs, path and crypto (the build inlines it; see scripts/build-bridge.mjs).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/** `secret`: the reason says something about the key or the state files (paths, owners, modes). It goes to the bridge log only; what reaches the chat is generic (signBook.ts). */
export type SignRes<T extends object = object> = ({ ok: true } & T) | { ok: false; reason: string; secret?: boolean };
export interface PinnedUpdateKey { id: string; key: string }
export interface SignedRecord { version: string; sha256: string; size: number; signedAt: string; minBridge?: string; keyId: string; signature: string }
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const failSecret = (reason: string): { ok: false; reason: string; secret: true } => ({ ok: false, reason, secret: true });

/** The fixed first line of the signed text: it binds a signature to this purpose (src/bridge.ts UPDATE_LABEL). */
export const SIGN_LABEL = "gilb-claude-code-bridge-update-v1";
export const KEY_MIN_BYTES = 64;
export const KEY_MAX_BYTES = 4096;
const ED25519_SPKI_PREFIX_LENGTH = 12;
const HEX64 = /^[0-9a-f]{64}$/;
const DOTTED = /^\d+(\.\d+)*$/;
export const SIGN_LOCK_STALE_MS = 15 * 60 * 1000;
export const SIGN_TIMEOUT_MS = 300_000;

/** The exact text a signature covers (UTF-8, LF, no trailing newline). The last line is always present, with nothing after `=` when there is no minBridge. */
export function canonicalText(m: { origin: string; version: string; sha256: string; size: number; signedAt: string; minBridge?: string | undefined }): string {
  return [SIGN_LABEL, `origin=${m.origin}`, `version=${m.version}`, `sha256=${m.sha256}`, `size=${m.size}`, `signedAt=${m.signedAt}`, `minBridge=${m.minBridge ?? ""}`].join("\n");
}

/**
 * The checks on the FOLDERS above a key or state file, before anything opens the file. Each folder must be a real directory (lstat: a link is refused, not followed),
 * and on POSIX owned by this user and not writable by group or others (so no one else can swap the file or a folder above it). Windows: only the not-a-link rule (there are no
 * mode bits to read). With `stopAt` (the person's home) every folder from the file's own up to AND INCLUDING `stopAt` is checked when the file is inside it; otherwise only the
 * file's own folder is (a temp folder's own links, such as macOS /var, are not ours to judge).
 */
export function parentsCheck(file: string, o: { platform?: string | undefined; uid?: number | undefined; stopAt?: string | undefined } = {}): SignRes {
  const platform = o.platform ?? process.platform;
  const uid = o.uid ?? (typeof process.getuid === "function" ? process.getuid() : undefined);
  const stop = o.stopAt ? path.resolve(o.stopAt) : null;
  const dirs: string[] = [];
  let dir = path.dirname(path.resolve(file));
  // With a home, the walk goes up to AND INCLUDING the home itself: a home that others can write lets them swap any folder under it.
  if (stop && path.resolve(file).startsWith(stop + path.sep)) { for (;;) { dirs.push(dir); if (dir === stop || dir === path.dirname(dir)) break; dir = path.dirname(dir); } } else dirs.push(dir);
  for (const d of dirs) {
    let st: fs.Stats;
    try { st = fs.lstatSync(d); } catch { return failSecret("a folder above the file is missing"); }
    if (st.isSymbolicLink()) return failSecret("a folder above the file is a link; it must be the folder itself");
    if (!st.isDirectory()) return failSecret("a folder above the file is not a folder");
    if (platform === "win32") continue;
    if (uid === undefined || st.uid !== uid) return failSecret("a folder above the file is not owned by this user");
    if ((st.mode & 0o022) !== 0) return failSecret("a folder above the file can be written by other users");
  }
  return { ok: true };
}

/** A bridge build number as signed: three numbers, no leading zero, each at most 2^31-1, the whole at most 64 characters, no pre-release or build suffix. */
export function strictVersion(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 64) return false;
  const m = /^(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})$/.exec(v);
  return m !== null && [m[1], m[2], m[3]].every((x) => Number(x) <= 2147483647);
}

/**
 * The checks on the key FILE, before anything opens it. lstat, never stat: a link (the end of the path, or the file itself) is refused, not followed.
 * POSIX: a regular file, one name, owned by this user, no group or other bits, 64 to 4096 bytes. Windows is not offered.
 * @returns the file's size, or the plain reason (never a path's contents)
 */
export function keyFileCheck(file: string, o: { platform?: string | undefined; uid?: number | undefined; home?: string | undefined } = {}): SignRes<{ size: number; dev: number; ino: number }> {
  const platform = o.platform ?? process.platform;
  if (platform === "win32") return fail("signing needs macOS on this version");
  if (typeof file !== "string" || !path.isAbsolute(file)) return failSecret("the signing key's location is not set");
  const up = parentsCheck(file, { platform, uid: o.uid, stopAt: o.home });
  if (!up.ok) return up;
  let st: fs.Stats;
  try { st = fs.lstatSync(file); } catch { return failSecret("the signing key file is missing"); }
  if (st.isSymbolicLink()) return failSecret("the signing key file is a link; it must be the file itself");
  if (!st.isFile()) return failSecret("the signing key is not a plain file");
  const uid = o.uid ?? (typeof process.getuid === "function" ? process.getuid() : undefined);
  if (uid === undefined || st.uid !== uid) return failSecret("the signing key file is not owned by this user");
  if ((st.mode & 0o077) !== 0) return failSecret("the signing key file can be read by other users; its mode must be 0600");
  if (st.nlink !== 1) return failSecret("the signing key file has more than one name");
  if (st.size < KEY_MIN_BYTES || st.size > KEY_MAX_BYTES) return failSecret("the signing key file has an implausible size");
  return { ok: true, size: st.size, dev: st.dev, ino: st.ino };
}

/** Reads the key file's bytes through ONE descriptor: opened without following a link, and the descriptor (not the name) re-checked, so a swap after the lstat shows. */
function readKeyBytes(file: string, size: number, uid: number | undefined, id: { dev: number; ino: number }): Buffer | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    // The descriptor must be the very file the lstat checked: same device and inode, or the name was swapped between the two.
    if (!st.isFile() || st.dev !== id.dev || st.ino !== id.ino || st.size !== size || (st.mode & 0o077) !== 0 || st.nlink !== 1 || (uid !== undefined && st.uid !== uid)) return null;
    const buf = Buffer.alloc(size);
    let got = 0;
    while (got < size) { const n = fs.readSync(fd, buf, got, size - got, got); if (n === 0) break; got += n; }
    return got === size ? buf : null;
  } catch { return null; } finally { if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } } }
}

function checkPinned(keys: unknown): keys is PinnedUpdateKey[] {
  return Array.isArray(keys) && keys.length > 0 && keys.every((k) => k && typeof k.id === "string" && k.id !== "" && typeof k.key === "string" && Buffer.from(k.key, "base64").length === 32);
}

/**
 * Signs one bridge file's update text. Order: arguments, the key FILE's checks, then (only then) the read; the key's public half must equal a pinned update key,
 * which gives the key id; build the canonical text; sign; verify with the public half; return the .sig.json object. Nothing here returns or logs key material.
 * @param a.updateKeys - the bridge's own pinned keys (id, 32 raw bytes as base64), never the checkout's file
 * @param a.origin - the bridge's own UPDATE_ORIGIN
 * @param a.served - sha256, size and version the bridge computed from git objects and re-checked
 */
export function signBridge(a: { keyPath: string; updateKeys: readonly PinnedUpdateKey[]; origin: string; served: { sha256: string; size: number; version: string }; now?: Date | undefined; minBridge?: string | undefined; platform?: string | undefined; uid?: number | undefined; home?: string | undefined }): SignRes<{ record: SignedRecord }> {
  const { served } = a;
  if (typeof a.origin !== "string" || a.origin === "") return fail("the update origin is not set");
  if (!checkPinned(a.updateKeys)) return failSecret("this bridge has no usable pinned update keys");
  if (!served || !HEX64.test(served.sha256) || !Number.isSafeInteger(served.size) || served.size <= 0 || !strictVersion(served.version)) return fail("the bytes to sign are not described correctly");
  if (a.minBridge !== undefined && (typeof a.minBridge !== "string" || !DOTTED.test(a.minBridge))) return fail("minBridge must be dotted numbers");
  // --- the key file, before it is opened ---
  const chk = keyFileCheck(a.keyPath, { platform: a.platform, uid: a.uid, home: a.home });
  if (!chk.ok) return chk;
  const uid = a.uid ?? (typeof process.getuid === "function" ? process.getuid() : undefined);
  const bytes = readKeyBytes(a.keyPath, chk.size, uid, chk);
  if (!bytes) return failSecret("the signing key file changed while it was read, or could not be read");
  // --- the key object lives only in this block ---
  let privateKey: crypto.KeyObject;
  try { privateKey = crypto.createPrivateKey(bytes); } catch { return failSecret("the signing key file is not a private key this bridge can use"); } finally { bytes.fill(0); }
  if (privateKey.asymmetricKeyType !== "ed25519") return failSecret("the signing key is not an ed25519 key");
  const publicKey = crypto.createPublicKey(privateKey);
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(ED25519_SPKI_PREFIX_LENGTH).toString("base64");
  const pinned = a.updateKeys.find((k) => k.key === raw);
  if (!pinned) return failSecret("that key is not one of this bridge's pinned update keys");
  const unsigned = {
    version: served.version, sha256: served.sha256, size: served.size,
    signedAt: (a.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    ...(a.minBridge ? { minBridge: a.minBridge } : {}),
  };
  const text = canonicalText({ origin: a.origin, ...unsigned });
  const signature = crypto.sign(null, Buffer.from(text, "utf8"), privateKey).toString("base64");
  if (!crypto.verify(null, Buffer.from(text, "utf8"), publicKey, Buffer.from(signature, "base64"))) return fail("the new signature did not verify");
  return { ok: true, record: { ...unsigned, keyId: pinned.id, signature } };
}

// --- One signing at a time ---------------------------------------------------------------------------------------------

/** Takes the sign lock (created with the exclusive flag, holding our pid). A lock whose process is gone, or older than 15 minutes, is freed. @returns a release function, or the reason */
export function acquireSignLock(file: string, o: { now?: (() => number) | undefined; isAlive?: ((pid: number) => boolean) | undefined; platform?: string | undefined; uid?: number | undefined } = {}): SignRes<{ release: () => void }> {
  const alive = o.isAlive ?? ((pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } });
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); } catch { /* the open says it */ }
  // A state file: its folder must be ours alone (not a link, not writable by others), like the key's.
  const up = parentsCheck(file, { platform: o.platform, uid: o.uid });
  if (!up.ok) return failSecret(`the signing lock's folder is not safe: ${up.reason}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, "wx", 0o600);
      try {
        // The descriptor must be the file the name shows now (same device and inode), or the name was swapped under us.
        const a = fs.fstatSync(fd), b = fs.lstatSync(file);
        if (b.isSymbolicLink() || a.dev !== b.dev || a.ino !== b.ino) return fail("the signing lock file is not the file that was made");
        fs.writeSync(fd, String(process.pid));
      } finally { fs.closeSync(fd); }
      return { ok: true, release: () => { try { fs.unlinkSync(file); } catch { /* ignore */ } } };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") return fail("could not take the signing lock");
      let stale = false, seen = "";
      try {
        seen = fs.readFileSync(file, "utf8");
        const pid = Number(seen.trim());
        const age = (o.now?.() ?? Date.now()) - fs.statSync(file).mtimeMs;
        stale = !Number.isInteger(pid) || pid <= 0 || !alive(pid) || age > SIGN_LOCK_STALE_MS;
      } catch { stale = true; }
      if (!stale) return fail("another signing is running; try again when it has finished");
      // Atomic takeover: the stale lock is MOVED to a name of our own (only one of two racing processes can move it), then looked at once more. If what we moved is
      // not the lock we judged stale (another process had already replaced it, and we moved its fresh one), it is put back and we refuse.
      const mine = `${file}.stale-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
      try { fs.renameSync(file, mine); } catch { continue; } // someone else took it first: the next round opens or refuses
      let moved = "";
      try { moved = fs.readFileSync(mine, "utf8"); } catch { /* gone */ }
      if (moved !== seen) {
        try { fs.renameSync(mine, file); } catch { try { fs.unlinkSync(mine); } catch { /* ignore */ } }
        return fail("another signing is running; try again when it has finished");
      }
      try { fs.unlinkSync(mine); } catch { /* ignore */ }
    }
  }
  return fail("could not take the signing lock");
}

// --- The signing act -------------------------------------------------------------------------------------------------------

/**
 * The act after the person's confirmed card. Takes the sign lock, then within SIGN_TIMEOUT_MS: re-computes the bytes from git objects (`recompute`) and
 * aborts BEFORE the key is read unless they equal the card's (B13/B17); then signs.
 * @param a.recompute - runs the bytes computation again (signCommit.ts computeBytes); a failed run is a refusal
 */
export async function signNow(a: {
  lockFile: string; keyPath: string; updateKeys: readonly PinnedUpdateKey[]; origin: string;
  card: { sha256: string; size: number; version: string };
  recompute: () => Promise<SignRes<{ served: { sha256: string; size: number; version: string } }>>;
  timeoutMs?: number | undefined; now?: Date | undefined; minBridge?: string | undefined; platform?: string | undefined; uid?: number | undefined; home?: string | undefined; clock?: (() => number) | undefined; isAlive?: ((pid: number) => boolean) | undefined;
}): Promise<SignRes<{ record: SignedRecord }>> {
  if ((a.platform ?? process.platform) === "win32") return fail("signing needs macOS on this version");
  const lock = acquireSignLock(a.lockFile, { now: a.clock, isAlive: a.isAlive, platform: a.platform, uid: a.uid });
  if (!lock.ok) return lock;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The limit is a real stop, not only an answer: once it has run out, `cancelled` is set and the work checks it right before the key is opened, so nothing proceeds
  // after the limit (the first design answered "took too long" while the orphaned work went on to read the key). The lock is released only when the work has stopped.
  let cancelled = false;
  const LATE = "signing took too long and was stopped; nothing was signed";
  const work = (async (): Promise<SignRes<{ record: SignedRecord }>> => {
    const again = await a.recompute();
    if (cancelled) return fail(LATE);
    if (!again.ok) return again;
    const s = again.served;
    if (s.sha256 !== a.card.sha256 || s.size !== a.card.size || s.version !== a.card.version) return fail("the bridge file changed after the card was made; ask again");
    if (cancelled) return fail(LATE);
    // From here to the end is synchronous: the key is opened, used and dropped inside signBridge, with no step that can be cut off in the middle.
    return signBridge({ keyPath: a.keyPath, updateKeys: a.updateKeys, origin: a.origin, served: s, now: a.now, minBridge: a.minBridge, platform: a.platform, uid: a.uid, home: a.home });
  })();
  const limit = new Promise<SignRes<{ record: SignedRecord }>>((resolve) => { timer = setTimeout(() => { cancelled = true; resolve(fail(LATE)); }, a.timeoutMs ?? SIGN_TIMEOUT_MS); });
  try {
    return await Promise.race([work, limit]);
  } finally {
    if (timer) clearTimeout(timer);
    if (cancelled) void work.then(() => lock.release(), () => lock.release());
    else lock.release();
  }
}
