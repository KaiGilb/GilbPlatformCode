/**
 * Approved actions (0.4.2): how a code turn can ASK for one fixed action to be run for the person, and how the person's one click runs it.
 *
 * The agent can only ASK (`request_action`). The bridge checks the request against a CLOSED registry (ACTION_KINDS): a kind that is not in it, a database
 * migration, a free command, an ssh shell, the disk unlock, vault deletion and a change to the registry have no kind at all, so they are refused as unknown.
 * Only the app, over a paired link, can run a pending request, and only after the checks of `approve()` in their fixed order. There is no approve tool
 * in the chat's tool set. This file is inlined into bridge/bridge.mjs by scripts/build-bridge.mjs (see settingGrants.ts); keep its imports to fs, path, crypto
 * (the file check of settingGrants.ts, plainFileCheck, is handed in as an option, so there is no import between the two).
 *
 * WHAT THIS PROTECTS AND WHAT IT DOES NOT (Kai, 2026-11-28; the computer is the release authority):
 *  - The ship key `<state>/ship/gilb_ship_kai-bridge` must exist on this computer, as a plain file with one name and mode 0600, inside a real (not linked)
 *    `<state>/ship` folder, be an unencrypted OpenSSH private key, and be THE key first seen (its public-key fingerprint is pinned in `<state>/ship/pinned-fingerprint`).
 *    All of it is checked on EVERY request and EVERY approval (never remembered from start). A computer without it cannot ship: nothing is listed, everything is
 *    refused with CANNOT_SHIP. Only the public part of the key is ever derived from its bytes; the bytes are never kept, logged or sent.
 *  - The Origin check (the approving pairing must have been issued to exactly the one origin the host names, whole-string) stops OTHER WEB PAGES only. A local program can send any
 *    Origin header, so it is not proof of anything against a local attacker.
 *  - The real proof is the pairing code (shown on Kai's own computer) plus the key on disk: the same trust as pairing today. Anyone who can run code as Kai
 *    can already read the key and ship without the bridge, so this adds no new power for that attacker, and it stops everything that is weaker than that
 *    (a web page, a chat session, another person's pairing, another project).
 *  - `principalHash` is only a label the page sent at pairing; no ship decision reads it. The bridge cannot verify a WebID (no DPoP or OIDC check exists).
 *  - A result is DATA for the chat. A "ship Y" inside a log or a result never runs anything: only a new request and a new click can.
 */
import { releaseFor, reasonSentence } from "./releaseAuthority.js";
import type { ReleasePairing, ReleaseReason, ReleaseReq, ReleaseWho } from "./releaseAuthority.js";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/** The file check of settingGrants.ts (plainFileCheck), the same one that guards the grant secret. Handed in so this file imports nothing of the bridge's. */
export type FileCheck = (file: string, o?: { mode600?: boolean; platform?: string; readBytes?: boolean; maxBytes?: number }) => { ok: true; bytes?: Buffer } | { ok: false; reason: string };

/** The one sentence every ship refusal says when this computer has no usable key. */
export const CANNOT_SHIP = "this computer cannot ship; ask Kai";
export const SHIP_KEY_NAME = "gilb_ship_kai-bridge";
export const GRANT_KIND = "setting.grant";
export const SHIP_BACKEND = "ship.backend";
/** Signing a bridge release (0.4.3): run by the sign book (signBook.ts), not by the ship book below, which refuses every kind but SHIP_BACKEND. */
export const BRIDGE_SIGN = "bridge.sign";
export const REQUEST_ACTION_TOOL = "request_action";
export const ACTION_STATUS_TOOL = "action_status";
/** Tool names the bridge answers itself; a tool the page supplies under these names is never offered. */
export const ACTION_TOOL_NAMES: readonly string[] = [REQUEST_ACTION_TOOL, ACTION_STATUS_TOOL];
/** Kinds that have no entry and never will in v1: named only so the refusal can say so. Everything not in ACTION_KINDS is refused anyway. */
export const NEVER_KINDS: readonly string[] = ["db.migrate", "disk.unlock", "vault.delete", "shell", "ssh", "exec", "registry.change", "ship.static", "deploy-key"];
export const GRANT_TTL_MS = 10 * 60 * 1000;
export const LOG_TAIL_LINES = 200;
const MAX_CALLS_PER_TURN = 20;
const MAX_KEPT = 50;
const MAX_CARD_LOG_LINES = 200;
/** Most commits one ship may carry. Above it the review is too big to be checked commit by commit, so the request is refused (M2). */
export const MAX_RANGE_COMMITS = 1000;
/** Most GitHub lookups one range check may make (F4, R3-4): every commit's pull request list, every pull request, review page and reviewer permission. A normal 100-commit range needs about 300. Beyond the cap the request is refused, so a big range cannot use up the person's GitHub rate limit. */
export const MAX_LOOKUPS = 1200;
/** Longest line the redactor looks at (R3-1): a longer one is cut here, BEFORE any pattern runs, and marked. */
export const MAX_LINE = 8192;
/** A request for the same kind and arguments within this time reuses the last request-time check instead of asking GitHub again (R3-4). */
export const CHECK_REUSE_MS = 60_000;
/** At most this many request-time range checks per minute per bridge (R3-4); the approval's and the act's re-checks are never throttled, they are the safety. */
export const CHECKS_PER_MINUTE = 3;
/** GitHub calls one bridge may make per hour across all checks (R4-7); beyond it a check is refused until the hour is over. Counted on the same ticks as MAX_LOOKUPS. */
export const MAX_CALLS_PER_HOUR = 3000;
/** The run log file of one action stops here (R4-3): `[log cut at 5 MB]` is written once and the rest is dropped from the FILE (memory keeps its own caps). */
export const MAX_RUN_LOG_BYTES = 5 * 1024 * 1024;
/** Most lines an open private-key block hides when no END ever comes (R4-1). */
const MAX_KEY_BLOCK_LINES = 1000;
const GH_PAGE = 100;
const GH_MAX_PAGES = 50;
const SHA40 = /^[0-9a-f]{40}$/;
const REQUEST_ID = /^[0-9a-f]{24}$/;

/**
 * What the gate answers (GilbServerOps gate/gilb-ship-gate header; the wording follows ship/ship-backend-as.sh describe_rc). The stand-in in the tests mirrors these.
 * 255 is not the gate's: it is ssh's own "could not connect", so no ship ran (the client also has 10, 11 and 12, which are its own usage and file checks and never reach here).
 */
export const CONNECT_FAILED_EXIT = 255;
export const SHIP_EXIT_MEANING: Record<number, string> = {
  0: "shipped", 1: "a step failed", 2: "the gate refused the request", 3: "the gate refused the SHA (not on main, already live, older than live, diverged, or live unreadable)",
  4: "busy: another ship is running", 5: "a database migration is pending for that commit: ask Kai", 6: "the gate had a fault or lost its lock",
  [CONNECT_FAILED_EXIT]: "could not connect (is Tailscale on?)",
};

// --- the closed registry -----------------------------------------------------------------------------------------------

export interface ActionKind {
  name: string;
  /** Strict, anchored regexes, one per argument; no other key is accepted. Empty for a kind that another module checks (setting.grant). */
  argSchema: Record<string, RegExp>;
  /** The project ids whose chats may request it. `null`: any project (checked by the module behind it). */
  projects: readonly string[] | null;
  /** Who may approve: this computer, by the key on disk (+ the origin and the session owner). The only value in v1. */
  approvers: "releaseAuthority";
}
export const ACTION_KINDS: Readonly<Record<string, ActionKind>> = Object.freeze({
  [GRANT_KIND]: { name: GRANT_KIND, argSchema: {}, projects: null, approvers: "releaseAuthority" },
  [SHIP_BACKEND]: { name: SHIP_BACKEND, argSchema: { sha: SHA40 }, projects: ["GilbPlatform"], approvers: "releaseAuthority" },
  // argSchema lists the three required keys (sha256 is optional); the sign book checks them with the checks of signCommit.ts, which are stricter than a pattern here.
  [BRIDGE_SIGN]: { name: BRIDGE_SIGN, argSchema: { branch: /^.*$/, sha: SHA40, version: /^\d+\.\d+\.\d+$/ }, projects: ["GilbApp"], approvers: "releaseAuthority" },
});

/** The key file of this install's ships. */
export const shipKeyPath = (stateDir: string) => path.join(stateDir, "ship", SHIP_KEY_NAME);

export const PIN_NAME = "pinned-fingerprint";
/** The pin file of this install: the fingerprint of the first valid ship key seen (5d). Delete it, and only then, to accept a different key. */
export const pinPath = (stateDir: string) => path.join(stateDir, "ship", PIN_NAME);
const MAX_KEY_BYTES = 16 * 1024;

/**
 * Reads the public part out of an OpenSSH private key file (the `openssh-key-v1` structure) without running ssh-keygen (it may be missing, on Windows for one).
 * Structural only: the armor lines, the base64 body, the magic `openssh-key-v1\0`, cipher and KDF names, ONE key, and its public blob. A key with a passphrase
 * (cipher other than "none") is refused: the ship runs with BatchMode, so it could never be used. Every length is bounds-checked; nothing here throws.
 * The fingerprint is what `ssh-keygen -l` prints: `SHA256:` + base64 (no padding) of the SHA-256 of the public key blob.
 * @param bytes - the key file's bytes
 * @returns the fingerprint, or the reason the file is not a usable OpenSSH private key
 */
export function parseOpenSshKey(bytes: Buffer): { ok: true; fingerprint: string } | { ok: false; reason: string } {
  if (bytes.length === 0) return { ok: false, reason: "empty" };
  const text = bytes.toString("utf8").replace(/\r\n/g, "\n").trim();
  const m = text.match(/^-----BEGIN OPENSSH PRIVATE KEY-----\n([A-Za-z0-9+/=\n]+)\n-----END OPENSSH PRIVATE KEY-----$/);
  if (!m) return { ok: false, reason: "not-openssh-key" };
  const body = Buffer.from(m[1]!.replace(/\n/g, ""), "base64");
  const magic = Buffer.from("openssh-key-v1\0", "latin1");
  if (body.length < magic.length + 16 || !body.subarray(0, magic.length).equals(magic)) return { ok: false, reason: "not-openssh-key" };
  let at = magic.length;
  const u32 = (): number | null => { if (at + 4 > body.length) return null; const v = body.readUInt32BE(at); at += 4; return v; };
  const str = (): Buffer | null => { const n = u32(); if (n === null || n > body.length - at) return null; const b = body.subarray(at, at + n); at += n; return b; };
  const cipher = str(), kdf = str(), kdfOptions = str(), count = u32();
  if (!cipher || !kdf || !kdfOptions || count === null) return { ok: false, reason: "not-openssh-key" };
  if (cipher.toString("latin1") !== "none") return { ok: false, reason: "encrypted" };
  if (count !== 1) return { ok: false, reason: "not-one-key" };
  const pub = str();
  if (!pub || pub.length < 8) return { ok: false, reason: "not-openssh-key" };
  return { ok: true, fingerprint: "SHA256:" + crypto.createHash("sha256").update(pub).digest("base64").replace(/=+$/, "") };
}

const foldPath = (p: string, platform: string) => (platform === "win32" || platform === "darwin" ? p.toLowerCase() : p);

/**
 * "" when the ship key is usable here; else the local reason (never the key). Asked afresh each time, in this order:
 *  1 `<state>/ship` is a real folder: not a symlink, junction or other link (lstat) and its real path is exactly `<real state>/ship` (a reparse point anywhere
 *    on the way shows as a different real path);
 *  2 the key passes THE check of the grant secret (plainFileCheck) with mode 0600: one name, plain, not a link (the mode is not asked on Windows);
 *  3 it is a non-empty, unencrypted OpenSSH private key (parseOpenSshKey);
 *  4 its fingerprint is the pinned one. The FIRST valid key seen is pinned (the pin file is written atomically, mode 0600, never overwritten); a different key
 *    is refused with how to re-pin on purpose: delete the pin file. A pin that cannot be read or written refuses (fail closed).
 * Only the public fingerprint is derived from the key's bytes: the bytes are never kept or logged.
 * @returns "" or a reason such as "missing", "mode", "symlink", "ship-folder-link", "empty", "not-openssh-key", "encrypted", "different key ..."
 */
export function shipKeyProblem(stateDir: string, check: FileCheck, platform: string = process.platform): string {
  const dir = path.join(stateDir, "ship");
  let st: fs.Stats;
  try { st = fs.lstatSync(dir); } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable"; }
  if (st.isSymbolicLink()) return "ship-folder-link";
  if (!st.isDirectory()) return "ship-folder-not-a-folder";
  try {
    if (foldPath(fs.realpathSync.native(dir), platform) !== foldPath(path.join(fs.realpathSync.native(stateDir), "ship"), platform)) return "ship-folder-link";
  } catch { return "unreadable"; }
  const r = check(shipKeyPath(stateDir), { mode600: true, platform, readBytes: true, maxBytes: MAX_KEY_BYTES });
  if (!r.ok) return r.reason;
  const k = parseOpenSshKey(r.bytes ?? Buffer.alloc(0));
  if (!k.ok) return k.reason;
  const pin = pinPath(stateDir);
  const seen = check(pin, { platform, readBytes: true, maxBytes: 200 });
  if (seen.ok) {
    const pinned = (seen.bytes ?? Buffer.alloc(0)).toString("utf8").trim();
    return pinned === k.fingerprint ? "" : `different key: this is not the ship key pinned at setup. If Kai changed the key on purpose, delete ${pin} and ask again (it is never replaced automatically)`;
  }
  if (seen.reason !== "missing") return `pin-unusable (${seen.reason}): delete ${pin} to pin the current key`;
  // First valid key seen: pin it. The temp file is made with wx and renamed into place, so a half-written pin is never read.
  const tmp = `${pin}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, k.fingerprint + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, pin); // every check here is synchronous, so none can pin between the read above and this rename
  } catch { fs.rmSync(tmp, { force: true }); /* the re-read below decides */ }
  const again = check(pin, { platform, readBytes: true, maxBytes: 200 });
  return again.ok && (again.bytes ?? Buffer.alloc(0)).toString("utf8").trim() === k.fingerprint ? "" : "pin-unusable: the pin could not be written";
}

// --- redaction -------------------------------------------------------------------------------------------------------

/**
 * Names that END in a secret word: `clientSecret`, `SecretAccessKey`, `x-api-key`, `AWS_SECRET_ACCESS_KEY`, `SSHPASS`, `secret_key`, `db_pwd` (matched case-insensitively).
 * Not `tokenizer`, `max_tokens` or `secretary`: those are not secrets. The part before the word is at most 64 characters: unbounded, every start inside a long run
 * of name characters scanned to the end of the run (quadratic, R3-1).
 */
const SECRET_NAME = "[a-z0-9_.-]{0,64}(?:password|passwd|pwd|passphrase|secret[_-]?key|secret|token|api[_-]?key|private[_-]?key|access[_-]?key|signing[_-]?key|credentials?|sshpass)";
// Every quantifier below is bounded or sits next to a disjoint class, so each pattern is linear in the line (and a line is cut at MAX_LINE before they run).
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_[A-Za-z0-9_]{20,}/g, /sk-[A-Za-z0-9_-]{16,}/g, /AKIA[0-9A-Z]{16}/g,
  /eyJ[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{8,4096}\.[A-Za-z0-9_-]{8,4096}/g, /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  // R2-1: Stripe (secret, restricted; live and test), Google API keys and npm tokens, each by its published shape.
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, /AIza[0-9A-Za-z_-]{35}/g, /npm_[A-Za-z0-9]{36}/g,
  /(Bearer|Basic)\s{1,16}[A-Za-z0-9._~+\/=-]{12,}/gi,
  // R3-2: `Authorization:` with ANY value (a scheme we do not know, no scheme, AWS4-HMAC-SHA256 ..., a Digest header with several fields): everything after the
  // header name, to the end of the line. And `Cookie:` / `Set-Cookie:`, which carry session secrets.
  /(Authorization["']?\s{0,16}[:=]\s{0,16}).*/gi,
  /((?:Set-)?Cookie["']?\s{0,16}[:=]\s{0,16}).*/gi,
  // A secret's NAME, bare or quoted (a JSON key), then `=`, `:`, `:=` or `=>`, then its value: quoted (any length, spaces and escaped quotes allowed: the whole
  // quoted value goes) or bare (6+ characters).
  new RegExp(`((?:["']?${SECRET_NAME}["']?)\\s{0,16}(?::=|=>|[=:])\\s{0,16})(?:"(?:[^"\\\\]|\\\\.){0,4096}"|'[^']{0,4096}'|\\S{6,})`, "gi"),
  // L3: the AWS secret key's own name, any case, quoted or not, `=` or `:` (also as JSON). Kept as it was in batch 4 (the name pattern above also covers it).
  /(aws_secret_access_key["']?\s{0,16}[=:]\s{0,16})["']?[^\s"',]+["']?/gi,
  // R3-2: command lines. `curl -u user:pass` (`--user`), `--password v` / `--password=v` (also passwd, passphrase, token, secret).
  /(\s(?:-u|--user)(?:\s+|=))[^\s:]{1,256}:\S+/g,
  /(--(?:password|passwd|passphrase|token|secret)(?:\s+|=))\S+/gi,
  // L3 + R2-1 + R3-2: credentials in a URL, `scheme://user:pass@host`, also with an EMPTY user (`redis://:pw@host`); only the userinfo goes, the host stays so the
  // log is still readable. A password may hold `@`: it runs to the LAST `@` before the host (the greedy part backs up to it). The scheme part is at most 32 characters.
  /(\b[a-z][a-z0-9+.-]{0,31}:\/\/)[^\s\/:@]{0,256}:[^\s\/]{0,2048}(?=@[^@\s\/]*)/gi,
];
// L3: terminal colour and title codes (CSI and OSC sequences). A token with a colour code in the middle of it would not match any pattern above.
const ANSI = /\u001b\[[0-9;?]*[ -\/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
// R2-1: any other control byte (C0 except tab, DEL, C1) and every zero-width or format character (\p{Cf}: ZWSP, ZWJ, BOM, bidi marks, soft hyphen): invisible, but they split a token.
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Cf}]/gu;
const KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/; // `( BLOCK)?`: a PGP key ends its title with BLOCK (L3)
const KEY_END = /-----END [A-Z ]*PRIVATE KEY( BLOCK)?-----/;
/**
 * Makes one redactor for one run's output. Feed it each line in order; it returns the text that may be shown, stored and logged: ANSI codes and invisible control, zero-width and format characters removed FIRST
 * (so a code inside a token cannot hide it; the codes are dropped from what is kept as well, a deploy log loses its colours and no escape code reaches the
 * card, the result or the log file), then token patterns, URL credentials and the AWS secret key replaced by `[redacted]`, and every line of a private-key
 * block (OpenSSH, RSA, PGP, ...) replaced by one marker (the state of an open key block is kept between lines).
 * @param o - TEST-ONLY: `maxLine` replaces the 8 KB cut (a test raises it to measure the patterns alone, without the cut that also protects them)
 * @returns a function taking a line and returning its redacted form
 */
export function createRedactor(o: { maxLine?: number } = {}) {
  const maxLine = o.maxLine ?? MAX_LINE;
  let inKey = false;
  let keyLines = 0;
  return (raw: string, hint?: LineHint): string => {
    // R4-1: a private-key header anywhere in the WHOLE line (indexOf, linear), or in the part the runner dropped (its hint), makes this a BEGIN line, even when the header lies
    // beyond or across the cut: the key body on the lines that follow is then hidden as for any BEGIN line, until its END (or MAX_KEY_BLOCK_LINES lines).
    const headerSeen = hint?.keyHeader === true || (raw.length > maxLine && raw.includes("-----BEGIN") && raw.includes("PRIVATE KEY"));
    if (!inKey && headerSeen) {
      const ended = hint?.keyHeader === true ? hint.keyEnded === true : raw.includes("-----END");
      inKey = !ended; keyLines = 0;
      return "[redacted: private key] [line cut at 8 KB; held a key header]";
    }
    // R3-1: a hostile line is cut BEFORE any pattern runs, so the work is bounded whatever the child prints; the cut is said in what is kept. R4-2: the cut also drops the
    // last partial token (back to the previous whitespace, at most 256 characters back), so a secret that straddles the cut shows none of its first part.
    let line = raw;
    if (raw.length > maxLine) {
      let end = maxLine;
      const from = Math.max(0, maxLine - 256);
      let ws = -1;
      for (let i = maxLine - 1; i >= from; i--) { const c = raw.charCodeAt(i); if (c === 32 || c === 9) { ws = i; break; } }
      end = ws >= 0 ? ws : from;
      line = raw.slice(0, end) + " [line cut at 8 KB]";
    }
    line = line.replace(ANSI, "").replace(INVISIBLE, "");
    if (inKey) { if (KEY_END.test(line) || ++keyLines >= MAX_KEY_BLOCK_LINES) inKey = false; return "[redacted: private key]"; }
    if (KEY_BEGIN.test(line)) { inKey = !KEY_END.test(line); keyLines = 0; return "[redacted: private key]"; }
    let out = line;
    for (const re of SECRET_PATTERNS) out = out.replace(re, (_m, p1) => (typeof p1 === "string" && !/^(Bearer|Basic)$/i.test(p1) ? p1 : "") + "[redacted]");
    return out;
  };
}

// --- effects, all injectable (the defaults are the real commands) ----------------------------------------------------

/** What the runner knows about a line it had to cut: the part it dropped held a private-key header (R4-1), and whether an END marker came after it. */
export interface LineHint { keyHeader?: boolean; keyEnded?: boolean }
export interface PrInRange { number: number; title: string; mergedBy: string | null; merged: boolean; review: "approved" | "changes-requested" | "none" }
export interface ShipDeps {
  /** True for fakes: a result then says MOCK and never REAL. */
  isMock?: boolean;
  /** The live backend's SHA from /version, or null when it cannot be read. */
  fetchVersion(): Promise<string | null>;
  /** Is `sha` an ancestor of (or equal to) origin/main? */
  onMain(sha: string): Promise<boolean>;
  /**
   * live..target: how the target stands against the live SHA, and what is in that range.
   * `aheadBy` is the number of commits the range should have (the compare endpoint's own count, the same number as `git rev-list --count live..sha`; -1 when unreadable);
   * `commits` are the SHAs actually listed after paging through every page; `noPr` are those listed commits that have no merged pull request into main.
   * The check refuses unless `commits.length === aheadBy`, so a list cut short by paging is never taken as complete (M2); `noPr` must be empty (M1).
   * `mergeBase` is the compare's base commit (where the range starts); it must be the live SHA, the SHAs must be unique and the last one must be the target (R2-3).
   */
  range(live: string, sha: string): Promise<{ relation: "ahead" | "identical" | "behind" | "diverged"; prs: PrInRange[]; aheadBy: number; commits: string[]; noPr: string[]; mergeBase: string | null }>;
  ci(sha: string): Promise<"success" | "failure" | "pending">;
  /** The change-log dry run: `available: false` when this repo has no change-log script (then the card says so and does not block). */
  changelogDryRun(sha: string): Promise<{ available: boolean; uncovered: number[] }>;
  /** Runs argv with execFile and no shell; each output line goes to onLine; resolves with the exit code (-1: could not start). */
  run(argv: string[], env: Record<string, string>, onLine: (l: string, hint?: LineHint) => void): Promise<number>;
  /** After exit 0 and REAL: branch from main, compile the change log for the SHA, open the PR. pr null + note when the repo has no such script. */
  gather(sha: string): Promise<{ pr: number | null; note?: string }>;
}

/**
 * The real runner: an absolute program and an argument array, no shell, stdin "ignore" (the child gets no input, like the gate client's `</dev/null`), stdout and
 * stderr piped and cut into lines. spawn, not execFile, because execFile cannot set stdio. `spawnImpl` is injectable so a test can see the exact call.
 * Resolves with the exit code; -1 when it could not start or was ended by a signal. A run that lasts over 30 minutes is stopped.
 */
export function runCommand(spawnImpl: typeof import("node:child_process").spawn, argv: string[], env: Record<string, string>, onLine: (l: string, hint?: LineHint) => void): Promise<number> {
  return new Promise((resolve) => {
    const [file, ...args] = argv;
    if (!file || !path.isAbsolute(file)) return resolve(-1); // an absolute path only: never a name looked up on PATH
    let tail = "";
    let done = false;
    // A line that grows past MAX_LINE with no newline is kept cut (one char over, so the redactor marks it) and the rest of it is dropped up to the next newline: the buffer
    // never holds more than a line's worth, whatever the child prints (R3-1). While dropping, the runner still LOOKS at what it drops (indexOf, linear) for a private-key
    // header and an END marker, with a 64-character overlap between chunks, and hands the finding on with the cut line (R4-1): a key printed after 8 KB on one line must
    // not leave its body unhidden on the lines that follow. The cut line is handed on when its newline (or the end of the output) arrives.
    let skipping = false;
    let held = "";
    let sawKey = false;
    let sawEnd = false;
    let carry = "";
    const look = (text: string) => {
      const hay = carry + text;
      if (hay.includes("-----BEGIN") && hay.includes("PRIVATE KEY")) sawKey = true;
      if (sawKey && hay.includes("-----END")) sawEnd = true;
      carry = hay.slice(-64);
    };
    const flushCut = () => { const hint: LineHint = sawKey ? { keyHeader: true, keyEnded: sawEnd } : {}; const l = held; held = ""; skipping = false; sawKey = false; sawEnd = false; carry = ""; onLine(l, hint); };
    const feed = (b: Buffer | string) => {
      tail += String(b);
      let i;
      while ((i = tail.indexOf("\n")) >= 0) {
        const l = tail.slice(0, i);
        tail = tail.slice(i + 1);
        if (skipping) { look(l); flushCut(); }
        else if (l.length > MAX_LINE) { held = l.slice(0, MAX_LINE + 1); look(l); flushCut(); }
        else onLine(l.replace(/\r$/, ""));
      }
      if (skipping) { look(tail); tail = ""; }
      else if (tail.length > MAX_LINE) { held = tail.slice(0, MAX_LINE + 1); look(tail); tail = ""; skipping = true; }
    };
    const finish = (code: number) => { if (done) return; done = true; clearTimeout(timer); if (skipping) flushCut(); else if (tail) onLine(tail); resolve(code); };
    let child: ReturnType<typeof spawnImpl>;
    try {
      child = spawnImpl(file, args, { shell: false, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch { return resolve(-1); }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 30 * 60 * 1000);
    child.stdout?.on("data", feed);
    child.stderr?.on("data", feed);
    child.on("error", () => finish(-1));
    child.on("close", (code: number | null) => finish(typeof code === "number" ? code : -1));
  });
}

// --- the book ---------------------------------------------------------------------------------------------------------

export interface ActionBookOptions {
  stateDir: string;
  now?: () => Date;
  log?: (s: string) => void;
  /** The origin an approval's pairing must have, whole-string; "" (the unit ships host-agnostic) means no pairing qualifies, so nothing can be approved. No environment variable. */
  shipOrigin: string;
  deps: ShipDeps;
  /** plainFileCheck of settingGrants.ts. */
  fileCheck: FileCheck;
  /** The ssh program (absolute path) and the gate's address. */
  sshPath: string;
  shipHost?: string;
  platform?: string;
  ttlMs?: number;
  /** TEST-ONLY: the projects that may request a ship (replaces the kind's own list). */
  shipProjects?: readonly string[];
  /** TEST-ONLY: the ids made for a request (default random). */
  newId?: () => string;
  /**
   * A monotonic clock in milliseconds (default `performance.now()`), used for the 60 s reuse and the per-minute window (R4-8): the wall clock can be stepped back or forward
   * (a person, NTP, a sleeping laptop), and a window kept on it stays shut or open for the wrong time. The wall clock (`now`) stays for what people see and for expiry
   * stamps: `createdAt`, `expiresAt`, the card's life (`exp`).
   */
  monotonic?: () => number;
  /** TEST-ONLY: the nonces made for a request (default 32 random bytes in hex). */
  newNonce?: () => string;
  /**
   * Why this computer's state folder may not be used for a ship ("" when it may): the bridge hands in its own check that the folder is not inside the code
   * folder or any place a code turn can write. Part of the book, so every caller of the ship function (the bridge and any library caller) is held to it.
   * Asked afresh at every request and approval. Absent: no extra place is barred (the book alone knows nothing of the code folder).
   */
  stateProblem?: () => string;
}
export interface Session {
  projectId: string; sessionId: string;
  /** sha256 hex of the pairing secret that started the session (Turn.owner). */
  owner: string;
  /** The REAL Origin the owning pairing was made with (authOrigin); only a pairing that may approve may ask (5e). */
  pairingOrigin: string | null;
  /** A relay pairing, and the verdict of the request that started the turn (see releaseAuthority.ts). Absent: a direct pairing. */
  pairing?: ReleasePairing;
  req?: ReleaseReq;
}
/** Thrown by an effect when the range needs more lookups than MAX_LOOKUPS: the request is refused with a plain sentence, nothing is checked half-way. */
export class RangeTooLarge extends Error { constructor(readonly why: string = `it needs more than ${MAX_LOOKUPS} GitHub lookups`) { super(why); this.name = "RangeTooLarge"; } }
/** Thrown by an effect when this bridge has used its GitHub call budget for the hour (MAX_CALLS_PER_HOUR). */
export class BudgetUsed extends Error { constructor() { super("GitHub budget for this hour is used"); this.name = "BudgetUsed"; } }
/** Thrown by an effect that could not reach GitHub or the gate at all (no network, gh missing, a timeout): the person is told to check the connection, nothing shipped. */
export class CouldNotConnect extends Error { constructor(m: string) { super(m); this.name = "CouldNotConnect"; } }

type Status = "checking" | "refused" | "ready" | "running" | "done" | "declined" | "expired";
interface Action {
  requestId: string; kind: string; args: Record<string, string>; argv: string[]; projectId: string; sessionId: string; owner: string;
  rangeHead: string; liveShaAtRequest: string; commitsDigest: string; prsDigest: string; nonce: string; exp: number; hash: string;
  status: Status; reason?: string; couldNotConnect?: true; createdAt: string; card?: Card | undefined; used: boolean; log: string[]; logPath: string; result?: ActionResult;
}
export interface Card {
  requestId: string; kind: string; project: string; session: string; argvLine: string; sha: string; liveSha: string; range: string;
  prs: PrInRange[]; commits: number; ci: string; changelog: { available: boolean; uncovered: number[] }; chained: string[]; purge: string; expiresAt: string; hash: string;
  buttons: string[]; log: string[];
}
export interface ActionResult {
  requestId: string; kind: string; args: Record<string, string>; exit: number; exitMeaning: string; verdict: "REAL" | "MOCK" | "UNPROVEN";
  liveSha: string | null; logTail: string[]; logPath: string; gatherPr: number | null; gatherNote?: string;
  /** True for exit 255: ssh could not reach the gate, so no ship ran. Not a ship failure. */
  couldNotConnect?: true;
}
export type RequestOutcome = { ok: true; requestId: string; status: "pending" } | { ok: false; reason: string; code?: ReleaseReason };
export type ApproveOutcome = { ok: true; status: "running" } | { ok: false; status: number; error: string; code?: ReleaseReason };

/** The text a hash is made of: keys sorted at every level, so the same request always has the same bytes. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
const eq = (a: string, b: string) => {
  const h = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

/** Run logs still being written: flushed synchronously if the process exits mid-run (R4-3). One listener for all of them. */
const activeFlushers = new Set<() => void>();
let exitHooked = false;
/** Writes out every run log that is still waiting in memory (called when the process exits; a test calls it mid-run). */
export function flushRunLogsNow(): void { for (const f of activeFlushers) { try { f(); } catch { /* the process is ending anyway */ } } }
function hookExitFlush(): void {
  if (exitHooked) return;
  exitHooked = true;
  process.on("exit", flushRunLogsNow);
}

export function createActionBook(o: ActionBookOptions) {
  const now = o.now ?? (() => new Date());
  const mono = o.monotonic ?? (() => performance.now());
  const log = o.log ?? (() => {});
  const platform = o.platform ?? process.platform;
  const shipOrigin = o.shipOrigin;
  const ttl = o.ttlMs ?? GRANT_TTL_MS;
  const host = o.shipHost ?? "100.64.103.65";
  const actions = new Map<string, Action>();
  const calls = new Map<string, number>();
  const settles = new Map<string, Promise<void>>();
  const runsDir = path.join(o.stateDir, "ship", "runs");

  /**
   * Why this computer cannot ship right now, or "": the build has no ship origin (fail closed: nobody could approve), the state folder is in a place a code turn
   * can write, or the ship key is not usable (see shipKeyProblem). Asked afresh each time.
   */
  const keyProblem = () => {
    if (!shipOrigin) return "no ship origin is set in this build (SHIP_ORIGIN is empty), so nothing can be approved";
    const sp = o.stateProblem?.() ?? "";
    if (sp) return `state-folder: ${sp}`;
    return shipKeyProblem(o.stateDir, o.fileCheck, platform);
  };
  /** Logs the LOCAL reason (never the key) and gives back the one sentence the caller may say. */
  const cannotShip = (why: string, where: string): string => { log(`ship refused (${where}): the ship key is not usable here: ${why}`); return CANNOT_SHIP; };

  /** Exactly what is run: an absolute program and fixed arguments; the only free part is the SHA, which is 40 hex or the request never gets here. */
  function argvFor(sha: string): string[] {
    // Option for option the gate's own client (GilbServerOps ship/ship-backend-as.sh:88-100): -T (no terminal), only the named key, no password, a
    // known host only, bounded connect and keep-alive, and the two SendEnv removals (no locale variables sent: the gate refuses a long list of names).
    // The request is the one string gate_parse_request accepts: `ship-backend <40 lowercase hex>`, at most 64 characters, only [a-z0-9 -].
    return [o.sshPath, "-T", "-i", shipKeyPath(o.stateDir), "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "PasswordAuthentication=no",
      "-o", "StrictHostKeyChecking=yes", "-o", `UserKnownHostsFile=${path.join(o.stateDir, "ship", "known_hosts")}`,
      "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=8", "-o", "SendEnv=-LC_*", "-o", "SendEnv=-LANG",
      `gilbship@${host}`, `ship-backend ${sha}`];
  }
  /** A minimal environment: no agent socket (only the key named in argv can be used), nothing else from the bridge's own. */
  function envFor(): Record<string, string> {
    const e: Record<string, string> = {};
    for (const k of platform === "win32" ? ["SystemRoot", "USERPROFILE", "PATH", "Path"] : ["PATH", "HOME"]) { const v = process.env[k]; if (v !== undefined) e[k] = v; }
    return e;
  }
  function sweep(): void {
    const t = now().getTime();
    for (const a of actions.values()) if ((a.status === "ready" || a.status === "checking") && t > a.exp) { a.status = "expired"; a.reason = "The request expired."; }
    while (actions.size > MAX_KEPT) {
      const old = [...actions.values()].find((a) => a.status !== "running" && a.status !== "ready" && a.status !== "checking");
      if (!old) break;
      actions.delete(old.requestId);
    }
  }
  const newId = o.newId ?? (() => crypto.randomBytes(12).toString("hex"));

  const reused = new Map<string, { at: number; v: Extract<Awaited<ReturnType<typeof verify>>, { reason: null }> }>();
  const checkTimes: number[] = [];
  const sha256 = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

  /**
   * The checks of the ship, run THREE times on the same code: at the request, at the approval click, and just before the ship act (L1: a check
   * made 10 minutes ago says nothing about CI, main or a review now). `bound` is what the card was made from; when given, anything that moved
   * (the live SHA, the commits of the range, the pull requests and their reviews) is a refusal too, so the card the person saw is the thing that runs.
   * Returns a reason to refuse, or the facts the card is made of. The order of the first checks is unchanged from 0.4.2.
   */
  async function verify(sha: string, bound?: { live: string; commitsDigest: string; prsDigest: string }): Promise<{ reason: string } | { reason: null; live: string; r: Awaited<ReturnType<ShipDeps["range"]>>; ci: string; commitsDigest: string; prsDigest: string }> {
    const live = await o.deps.fetchVersion();
    if (!live || !SHA40.test(live)) return { reason: "The live version could not be read from /version, so nothing can be compared." };
    if (bound && live !== bound.live) return { reason: "The live version changed since the card was made. A new request is needed." };
    if (!(await o.deps.onMain(sha))) return { reason: "That SHA is not on origin/main." };
    const r = await o.deps.range(live, sha);
    if (r.relation === "identical") return { reason: "That SHA is already live." };
    if (r.relation === "behind") return { reason: "That SHA is older than the live one. A rollback is a person's act, not a request." };
    if (r.relation !== "ahead") return { reason: "That SHA does not build on the live one (the histories have split)." };
    // M2 and R2-3: the size, the length, the uniqueness, the end and the start of the commit list, in one place (see commitListProblem).
    const listBad = commitListProblem(live, sha, r.aheadBy, r.commits, r.mergeBase);
    if (listBad) return { reason: listBad };
    const bad = r.prs.find((p) => !p.merged || p.review !== "approved");
    if (bad) return { reason: `Pull request #${bad.number} in the range is ${!bad.merged ? "not merged" : "not approved by a review"}.` };
    // M1: a commit with no merged pull request into main (a direct push) has had no review at all. An empty answer fails closed.
    if (!Array.isArray(r.noPr) || r.noPr.length > 0) return { reason: `Commit ${(r.noPr ?? [])[0] ?? "(unknown)"} in the range has no merged pull request into main, so it was never reviewed.` };
    const ci = await o.deps.ci(sha);
    if (ci !== "success") return { reason: `CI for that SHA is ${ci}, not green.` };
    const commitsDigest = sha256(r.commits.join("\n"));
    const prsDigest = sha256(canonicalJson(r.prs));
    if (bound && (commitsDigest !== bound.commitsDigest || prsDigest !== bound.prsDigest)) return { reason: "The range changed since the card was made (its commits, pull requests or reviews). A new request is needed." };
    return { reason: null, live, r, ci, commitsDigest, prsDigest };
  }

  /** The sentence for a check that threw. A failure to reach GitHub or the gate at all is said plainly and flagged `couldNotConnect` (M11); nothing shipped either way. */
  function failText(a: Action, e: unknown): string {
    if (e instanceof BudgetUsed) return "GitHub budget for this hour is used; try later. Nothing was shipped.";
    if (e instanceof RangeTooLarge) return `The range is too large to check (${e.why}); ship a smaller range.`;
    if (e instanceof CouldNotConnect) { a.couldNotConnect = true; return `Could not reach GitHub or the server (${e.message}). Check the network (and Tailscale), then ask again. Nothing was shipped.`; }
    return `a check could not run: ${(e as Error).message}`;
  }

  /** Check 1 of 3, at the request: the checks plus the change-log dry run; fills the card. Returns a reason when the request must be refused (no card). */
  async function precheck(a: Action): Promise<string | null> {
    const sha = a.args.sha!;
    // R3-4: GitHub is not asked more than the person's rate limit allows. The same kind and arguments within CHECK_REUSE_MS reuse the last request-time check (card
    // and click still re-check FRESH, below: only the request is throttled), and at most CHECKS_PER_MINUTE request-time checks actually run per minute per bridge.
    const key = `${a.kind}|${canonicalJson(a.args)}`;
    const t = mono();
    let hit = reused.get(key);
    if (hit && t - hit.at >= CHECK_REUSE_MS) { reused.delete(key); hit = undefined; }
    if (!hit) {
      while (checkTimes.length > 0 && t - checkTimes[0]! >= 60_000) checkTimes.shift();
      if (checkTimes.length >= CHECKS_PER_MINUTE) return "The range was checked too often; try again in a minute.";
      checkTimes.push(t);
      const v0 = await verify(sha);
      // R4-5: only a READY result is reused. A refusal ("CI pending", an unreadable /version) or an error would be replayed for a minute after it was fixed.
      if (v0.reason === null) { hit = { at: t, v: v0 }; reused.set(key, hit); while (reused.size > 50) reused.delete(reused.keys().next().value as string); }
      else return v0.reason;
    }
    const v = hit.v;
    const { live, r, ci } = v;
    a.liveShaAtRequest = live;
    const cl = await o.deps.changelogDryRun(sha);
    if (cl.uncovered.length > 0) return `The change-log dry run has UNCOVERED: ${cl.uncovered.map((n) => `#${n}`).join(", ")}.`;
    a.rangeHead = sha;
    a.commitsDigest = v.commitsDigest;
    a.prsDigest = v.prsDigest;
    a.exp = now().getTime() + ttl;
    // L1: the card is bound to the thing, the commit, the whole range base..head (and what is in it) and the hash of all of it.
    const preimage = { kind: a.kind, args: a.args, argv: a.argv, projectId: a.projectId, sessionId: a.sessionId, rangeHead: a.rangeHead, range: `${live}..${sha}`, commitsDigest: a.commitsDigest, prsDigest: a.prsDigest, liveShaAtRequest: live, nonce: a.nonce, exp: a.exp };
    a.hash = sha256(canonicalJson(preimage));
    a.card = {
      requestId: a.requestId, kind: a.kind, project: a.projectId, session: a.sessionId, argvLine: a.argv.join(" "), sha, liveSha: live, range: `${live}..${sha}`, prs: r.prs, commits: r.commits.length,
      ci, changelog: cl, chained: cl.available ? ["after a real ship: change-log branch and pull request"] : ["change log: not available for this repo"],
      purge: "not needed (a backend ship changes no static asset)", expiresAt: new Date(a.exp).toISOString(), hash: a.hash, buttons: ["Yes, ship", "No"], log: [],
    };
    return null;
  }

  /** Checks 2 and 3 of 3 (at the click, and just before the act): the same checks, bound to the card. A failure kills the request: a new card is needed. */
  async function recheck(a: Action, where: string): Promise<string | null> {
    let bad: string | null;
    try { const v = await verify(a.args.sha!, { live: a.liveShaAtRequest, commitsDigest: a.commitsDigest, prsDigest: a.prsDigest }); bad = v.reason; } catch (e) { bad = failText(a, e); }
    if (bad) { log(`ship refused (${where}): ${bad}`); a.status = "refused"; a.reason = `${bad} (checked again ${where}; nothing was shipped; a new request is needed)`; a.card = undefined; return a.reason; }
    return null;
  }

  async function execute(a: Action): Promise<void> {
    const redact = createRedactor();
    try { fs.mkdirSync(runsDir, { recursive: true, mode: 0o700 }); } catch { /* the log then lives in memory only */ }
    // R4-3: the run log is written in blocks, not one syscall per line (a script that prints a million short lines froze the bridge for 19 s on appendFileSync alone).
    // Lines wait in `pending` until 64 KB are there, or 250 ms have passed, or the run ends (and, as a last resort, when the process exits). The FILE stops at
    // MAX_RUN_LOG_BYTES with one `[log cut at 5 MB]` line; the in-memory log and the card keep their own caps. The card's log is refreshed on the same timer, not per line.
    let pending: string[] = [];
    let pendingBytes = 0;
    let fileBytes = 0;
    let fileCut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (a.card) a.card.log = a.log.slice(-MAX_CARD_LOG_LINES);
      if (pending.length === 0) return;
      let text = pending.join("");
      pending = []; pendingBytes = 0;
      if (fileCut) return;
      const room = MAX_RUN_LOG_BYTES - fileBytes;
      if (Buffer.byteLength(text) > room) { text = Buffer.from(text).subarray(0, Math.max(0, room)).toString("utf8") + "\n[log cut at 5 MB]\n"; fileCut = true; }
      try { fs.appendFileSync(a.logPath, text, { mode: 0o600 }); fileBytes += Buffer.byteLength(text); } catch { /* memory still has it */ }
    };
    activeFlushers.add(flush);
    hookExitFlush();
    const onLine = (l: string, hint?: LineHint) => {
      const c = redact(l, hint);
      a.log.push(c);
      if (a.log.length > 6000) a.log.splice(0, a.log.length - 5000); // trimmed in batches: a splice per line past the cap is quadratic
      if (!fileCut) { pending.push(c + "\n"); pendingBytes += c.length + 1; }
      if (pendingBytes >= 64 * 1024) flush();
      else if (!timer) { timer = setTimeout(flush, 250); timer.unref?.(); }
    };
    // Check 3 of 3: just before the act. Nothing is spawned if it fails.
    if (await recheck(a, "just before the ship act")) { activeFlushers.delete(flush); return; }
    let exit = -1;
    try { exit = await o.deps.run(a.argv, envFor(), onLine); } catch (e) { onLine(`could not run: ${(e as Error).message}`); }
    flush();
    activeFlushers.delete(flush);
    let liveSha: string | null = null;
    try { liveSha = await o.deps.fetchVersion(); } catch { liveSha = null; }
    // REAL only when /version, read off the box after the run, is the SHA (a MOCK dependency set can never say REAL).
    const verdict: ActionResult["verdict"] = o.deps.isMock ? "MOCK" : liveSha === a.args.sha ? "REAL" : "UNPROVEN";
    let gatherPr: number | null = null;
    let gatherNote: string | undefined;
    if (exit === 0 && verdict !== "UNPROVEN" && liveSha === a.args.sha) {
      try { const g = await o.deps.gather(a.args.sha!); gatherPr = g.pr; gatherNote = g.note; } catch (e) { gatherNote = `the change-log step failed: ${(e as Error).message}`; }
    }
    a.result = {
      requestId: a.requestId, kind: a.kind, args: a.args, exit, exitMeaning: SHIP_EXIT_MEANING[exit] ?? "could not run", verdict, liveSha,
      logTail: a.log.slice(-LOG_TAIL_LINES), logPath: a.logPath, gatherPr, ...(gatherNote ? { gatherNote } : {}), ...(exit === CONNECT_FAILED_EXIT ? { couldNotConnect: true as const } : {}),
    };
    a.status = "done";
  }

  return {
    /** The request tool. Only asks: the kind and arguments are checked, a key is required, and the prechecks run after this answers. */
    request(kind: unknown, args: unknown, s: Session, callId: string, offered?: readonly string[]): RequestOutcome {
      const made = (calls.get(callId) ?? 0) + 1;
      if (calls.size >= 1000 && !calls.has(callId)) calls.delete(calls.keys().next().value as string);
      calls.set(callId, made);
      if (made > MAX_CALLS_PER_TURN) return { ok: false, reason: `too many action requests in this turn (at most ${MAX_CALLS_PER_TURN}).` };
      const def = typeof kind === "string" && Object.prototype.hasOwnProperty.call(ACTION_KINDS, kind) ? ACTION_KINDS[kind] : undefined;
      if (!def || def.name !== SHIP_BACKEND) return { ok: false, reason: `unknown kind ${JSON.stringify(typeof kind === "string" ? kind.slice(0, 40) : kind)}${typeof kind === "string" && NEVER_KINDS.includes(kind) ? ", and it never will exist" : ""}. Kinds: ${(offered ?? Object.keys(ACTION_KINDS)).join(", ") || "none on this computer"}.` };
      // 5e: only a pairing that may approve may ask. A pairing that cannot approve would only hold the one live slot of the project (and the card the person
      // is about to click) without ever being able to use it. The owner is the session's own pairing, so ownership is true by construction here.
      const why = keyProblem();
      const auth = releaseFor(s, shipOrigin, { keyHolder: why === "", ownsSession: true });
      if (!auth.ok) {
        if (auth.reason === "not-key-holder") return { ok: false, reason: cannotShip(why, "request"), code: auth.reason };
        log(`ship request refused (${auth.reason}): this pairing may not ask for a ship.`);
        return { ok: false, reason: auth.reason === "origin" ? "this pairing may not approve a ship, so it may not ask for one." : reasonSentence(auth.reason, "ask for a ship"), ...(auth.reason ? { code: auth.reason } : {}) };
      }
      const allowed = def.name === SHIP_BACKEND && o.shipProjects ? o.shipProjects : def.projects;
      if (allowed && !allowed.includes(s.projectId)) return { ok: false, reason: `a chat in project ${JSON.stringify(s.projectId)} may not request ${def.name}.` };
      const a0 = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : null;
      const keys = a0 ? Object.keys(a0) : [];
      if (!a0 || keys.length !== Object.keys(def.argSchema).length || keys.some((k) => !Object.prototype.hasOwnProperty.call(def.argSchema, k))) return { ok: false, reason: `the arguments must be exactly: ${Object.keys(def.argSchema).join(", ")}.` };
      const clean: Record<string, string> = {};
      for (const k of keys) {
        const v = a0[k];
        if (typeof v !== "string" || !def.argSchema[k]!.test(v)) return { ok: false, reason: `argument ${k} must be a full 40-character lower-case hex SHA (no branch, tag or short SHA).` };
        clean[k] = v;
      }
      sweep();
      // One live request per project and kind: a flood must not wear the person down.
      for (const x of actions.values()) if ((x.status === "ready" || x.status === "checking" || x.status === "running") && x.projectId === s.projectId && x.kind === kind) return { ok: false, reason: "another request of this kind is already waiting or running for this project." };
      const requestId = newId();
      const a: Action = {
        requestId, kind: def.name, args: clean, argv: argvFor(clean.sha!), projectId: s.projectId, sessionId: s.sessionId, owner: s.owner, rangeHead: "", liveShaAtRequest: "", commitsDigest: "", prsDigest: "",
        nonce: (o.newNonce ?? (() => crypto.randomBytes(32).toString("hex")))(), exp: now().getTime() + ttl, hash: "", status: "checking", createdAt: now().toISOString(), used: false, log: [],
        logPath: path.join(runsDir, `${requestId}.log`),
      };
      actions.set(requestId, a);
      settles.set(requestId, (async () => {
        let bad: string | null;
        try { bad = await precheck(a); } catch (e) { bad = failText(a, e); }
        if (a.status !== "checking") return; // the owner cancelled it (or it expired) while the checks ran: that stands
        if (bad) { a.status = "refused"; a.reason = bad; a.card = undefined; } else a.status = "ready";
      })());
      return { ok: true, requestId, status: "pending" };
    },
    /** TEST/INTERNAL: resolves when the prechecks (or the run) of a request have finished. */
    async settled(requestId: string): Promise<void> { await settles.get(requestId); },
    /** What the chat's `action_status` shows: the state and, at the end, the result. Never the nonce or the hash. Only the session's own owner sees it. */
    status(requestId: unknown, owner: string): { status: Status | "unknown"; reason?: string; couldNotConnect?: true; result?: ActionResult } {
      sweep();
      const a = typeof requestId === "string" ? actions.get(requestId) : undefined;
      if (!a || a.owner !== owner) return { status: "unknown" };
      return { status: a.status, ...(a.reason ? { reason: a.reason } : {}), ...(a.couldNotConnect ? { couldNotConnect: true as const } : {}), ...(a.result ? { result: a.result } : {}) };
    },
    /** The cards of this owner's requests that are ready, running or finished: what GilbApp shows. */
    cards(owner: string): { card: Card; status: Status; result?: ActionResult }[] {
      sweep();
      return [...actions.values()].filter((a) => a.owner === owner && a.card && (a.status === "ready" || a.status === "running" || a.status === "done")).map((a) => ({ card: a.card!, status: a.status, ...(a.result ? { result: a.result } : {}) }));
    },
    /**
     * The person's one click. The checks run in this order; the FIRST that fails refuses and ships nothing:
     * 1 the key, 2 the pairing's origin, 3 the pairing owns the session, 4 the request is pending/unexpired/unused and the hash is the one shown,
     * 5 the prechecks again, now (check 2 of 3: CI, main, the range, the reviews; L1), then 6 the run, which checks once more just before the act (check 3 of 3).
     * A failure in 1-4 leaves the request as it was; a failure in 5 or 6 ends it as "refused" (the world moved, so a new card is needed).
     * The nonce is used up (synchronously, before any await) before the checks start, so two approvals at once run one ship.
     * @returns 202-style `running` once the run has started, else the refusal with its HTTP status.
     */
    async approve(requestId: unknown, hash: unknown, who: ReleaseWho): Promise<ApproveOutcome> {
      sweep();
      const a = typeof requestId === "string" && REQUEST_ID.test(requestId) ? actions.get(requestId) : undefined;
      const why = keyProblem();
      const auth = releaseFor(who, shipOrigin, { keyHolder: why === "", ownsSession: a !== undefined && a.owner === who.owner });
      if (!auth.ok) {
        if (auth.reason === "not-key-holder") return { ok: false, status: 403, error: cannotShip(why, "approval"), code: auth.reason };
        log(`ship approval refused (${auth.reason}).`);
        // Another pairing's request is "unknown" to this one, the same answer the turn routes give.
        if (auth.reason === "not-owner") return { ok: false, status: 404, error: "No such pending request.", code: auth.reason };
        return { ok: false, status: 403, error: "This page may not approve a ship.", ...(auth.reason ? { code: auth.reason } : {}) };
      }
      if (!a) return { ok: false, status: 404, error: "No such pending request." };
      if (a.status === "expired") return { ok: false, status: 410, error: "The request expired. Ask again." };
      if (a.status !== "ready" || a.used || !a.card) return { ok: false, status: a.status === "checking" ? 409 : 404, error: a.status === "checking" ? "The checks have not finished yet." : "No such pending request." };
      if (now().getTime() > a.exp) { a.status = "expired"; return { ok: false, status: 410, error: "The request expired. Ask again." }; }
      if (typeof hash !== "string" || !eq(a.hash, hash)) return { ok: false, status: 409, error: "The request is not the one that was shown." };
      for (const x of actions.values()) if (x.status === "running") return { ok: false, status: 409, error: "Another ship is running." };
      a.used = true; // the nonce is used up here, before any await, in the same tick as the check
      a.status = "running"; // also blocks every other approval while the checks below are read
      const bad = await recheck(a, "at the approval");
      if (bad) return { ok: false, status: 409, error: bad };
      settles.set(a.requestId, execute(a).catch((e) => { a.status = "done"; log(`ship run failed: ${(e as Error).message}`); }));
      return { ok: true, status: "running" };
    },
    /** The person's "no", or a cancel of a request still being checked (5e: a live request can be cancelled by its owner and by nobody else). The nonce is spent with it. */
    decline(requestId: unknown, owner: string): boolean {
      const a = typeof requestId === "string" ? actions.get(requestId) : undefined;
      if (!a || a.owner !== owner || (a.status !== "ready" && a.status !== "checking")) return false;
      a.status = "declined"; a.used = true;
      return true;
    },
    /** The turn that asked is over: its call count is dropped. */
    endTurn(callId: string): void { calls.delete(callId); },
    /** Is shipping possible on this computer right now? (asked afresh; for the tool list) */
    canShip(): boolean { return keyProblem() === ""; },
  };
}

// --- the real effects ---------------------------------------------------------------------------------------------------

/**
 * Whether the commit list of a range can be trusted as THE range (R2-3), or the plain reason it cannot: at least one commit, exactly `aheadBy` of them, no SHA twice
 * (a repeated page would hide the commits it displaced), the last one is the target, and the compare's base is the live SHA. Used by `verify` and by the real
 * `range`, which skips the per-commit lookups when this already says no.
 * @returns "" when the list is sound, else the reason
 */
export function commitListProblem(live: string, sha: string, aheadBy: number, commits: unknown, mergeBase: unknown): string {
  if (!Number.isInteger(aheadBy) || aheadBy < 0) return "The number of commits in the range could not be read, so the range cannot be checked.";
  if (aheadBy > MAX_RANGE_COMMITS) return `The range has ${aheadBy} commits, more than the ${MAX_RANGE_COMMITS} that can be checked one by one. Ship a smaller range.`;
  if (aheadBy < 1) return "The range has no commits, so there is nothing to ship.";
  if (!Array.isArray(commits) || commits.length !== aheadBy) return `GitHub listed ${Array.isArray(commits) ? commits.length : "no"} commits but the range has ${aheadBy}, so the range was not read in full.`;
  if (new Set(commits).size !== commits.length) return "GitHub listed the same commit more than once, so the range was not read in full.";
  if (commits[commits.length - 1] !== sha) return "The commits GitHub listed do not end with the target SHA, so the range was not read in full.";
  if (mergeBase !== live) return "The range does not start at the live SHA (GitHub's comparison base is not the live commit), so it cannot be trusted.";
  return "";
}

/** The access levels whose approval counts (L2). `triage` and `read` do not. */
const WRITE_ROLES: readonly string[] = ["write", "maintain", "admin"];

/**
 * Whether a pull request's reviews amount to an approval (L2). A reviewer's LATEST review of state APPROVED, CHANGES_REQUESTED or DISMISSED is the one that
 * stands (a COMMENTED review neither counts nor cancels). An approval counts only if all hold: it is that latest review; the reviewer is not the PR author
 * (nobody approves their own work); the review was made on the PR's final head commit (`commit_id` equals `headSha`, so code pushed after the approval is
 * unreviewed); and `canWrite(reviewer)` is true (an outsider's approval is not a review). A latest CHANGES_REQUESTED from anyone blocks, whatever their access.
 * Missing author or head SHA fails closed: nothing counts.
 * @param reviews - the PR's reviews, oldest first, as GitHub lists them (guess: `state`, `user.login`, `commit_id`)
 * @param author - login of the PR author
 * @param headSha - the PR's final head SHA
 * @param canWrite - does this login have write, maintain or admin access (false on any error)
 * @returns "approved", "changes-requested" or "none"
 */
export async function reviewVerdict(reviews: any[], author: unknown, headSha: unknown, canWrite: (login: string) => Promise<boolean>): Promise<PrInRange["review"]> {
  const last = new Map<string, any>();
  for (const rv of reviews) if (typeof rv.user?.login === "string" && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(rv.state)) last.set(rv.user.login, rv);
  if ([...last.values()].some((rv) => rv.state === "CHANGES_REQUESTED")) return "changes-requested";
  if (typeof author !== "string" || typeof headSha !== "string") return "none";
  for (const [login, rv] of last) {
    if (rv.state !== "APPROVED") continue;
    if (login === author) continue;
    if (rv.commit_id !== headSha) continue;
    if (!(await canWrite(login))) continue;
    return "approved";
  }
  return "none";
}

export interface RealDepsOptions { repo: string; versionUrl: string; ghPath: string; sshExec: typeof import("node:child_process").execFile; spawnImpl: typeof import("node:child_process").spawn; fetchImpl?: typeof fetch; /** A monotonic clock in ms for the hourly call budget (default performance.now()); TEST-ONLY to inject. */ clock?: () => number }
/**
 * The real defaults: `gh api` for every GitHub read (no bridge-owned clone: it needs no git credentials and no disk, and it works the same on Windows),
 * a plain https GET for /version, and execFile for the ship. They have NEVER been run against GitHub or the server from this code (UNPROVEN).
 * Every list is read page by page (`per_page=100&page=N`, until a short page), never just the first page: the unit tests' gh is a stand-in that imitates the
 * endpoint shapes by GUESS (not measured on real GitHub), so what paging really returns is UNPROVEN.
 * There is no git clone here, so `git rev-list --count live..sha` is read as the compare endpoint's `ahead_by` (guess: GitHub computes the same number).
 * @param r - the repo, URLs, programs and the child-process functions to use (the tests hand in fakes)
 * @returns the effects the action book needs
 */
export function realShipDeps(r: RealDepsOptions): ShipDeps {
  const gh = (apiPath: string): Promise<any> => new Promise((resolve, reject) => {
    r.sshExec(r.ghPath, ["api", apiPath], { shell: false, timeout: 30_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      // M11: gh missing, a timeout, or a network error is "could not connect", said plainly. The words gh prints for a network error are a GUESS (not measured here).
      if (err) {
        const code = (err as NodeJS.ErrnoException).code;
        const unreachable = code === "ENOENT" || code === "ETIMEDOUT" || code === "ECONNREFUSED" || (err as { killed?: boolean }).killed === true || /error connecting|could not resolve|no such host|network is unreachable|i\/o timeout|dial tcp/i.test(String(stderr ?? ""));
        return reject(unreachable ? new CouldNotConnect(code === "ENOENT" ? "gh is not installed here" : "gh could not reach GitHub") : err);
      }
      try { resolve(JSON.parse(String(stdout))); } catch (e) { reject(e); }
    });
  });
  /** One page of a list. The page number is the only thing added to the path. */
  const pageOf = (apiPath: string, n: number) => gh(`${apiPath}${apiPath.includes("?") ? "&" : "?"}per_page=${GH_PAGE}&page=${n}`);
  /**
   * Reads a whole list: page after page until one comes back short (or `want` items are in hand), at most GH_MAX_PAGES pages.
   * `pick` takes the items out of a page (the list itself, or an object's field). Returns the items and the first page (for fields such as total_count).
   */
  async function all(apiPath: string, pick: (page: any) => any[], want = Infinity, tick: () => void = () => {}): Promise<{ items: any[]; first: any }> {
    const items: any[] = [];
    let first: any;
    for (let n = 1; n <= GH_MAX_PAGES; n++) {
      tick();
      const page = await pageOf(apiPath, n);
      if (n === 1) first = page;
      const got = pick(page) ?? [];
      items.push(...got);
      if (got.length < GH_PAGE || items.length >= want) break;
      // R3-5: the last page we are allowed to read is still full, so there may be more that we never saw (a late CHANGES_REQUESTED, a dismissal): fail closed.
      if (n === GH_MAX_PAGES) throw new RangeTooLarge(`a list has ${GH_MAX_PAGES * GH_PAGE} or more entries, too many to read`);
    }
    return { items, first };
  }
  // R4-7: an hourly budget of GitHub calls for this bridge, across all checks, counted on the same ticks as the per-check cap. A fixed window on the monotonic clock
  // (R4-8: the wall clock can be stepped). When it is used up a check is refused until the hour is over; the person's click and the act count too (they are checks),
  // so with no budget they are refused and nothing ships: the fail-closed side.
  const clock = r.clock ?? (() => performance.now());
  let hourStart = clock();
  let hourCalls = 0;
  const spend = () => {
    const t = clock();
    if (t - hourStart >= 60 * 60_000) { hourStart = t; hourCalls = 0; }
    if (++hourCalls > MAX_CALLS_PER_HOUR) throw new BudgetUsed();
  };
  const repo = r.repo;
  return {
    async fetchVersion() {
      try {
        const res = await (r.fetchImpl ?? fetch)(r.versionUrl, { signal: AbortSignal.timeout(15_000) });
        if (!res.ok) return null;
        const j: any = await res.json();
        const v = [j?.sha, j?.commit, j?.gitSha, j?.git?.sha].find((x) => typeof x === "string" && SHA40.test(x));
        return v ?? null;
      } catch { return null; }
    },
    async onMain(sha) { const c = await gh(`repos/${repo}/compare/${sha}...main`); return c.status === "behind" || c.status === "identical"; },
    async range(live, sha) {
      const cmp = `repos/${repo}/compare/${live}...${sha}`;
      spend();
      const probe = await pageOf(cmp, 1);
      const relation = probe.status === "ahead" || probe.status === "identical" || probe.status === "behind" ? probe.status : "diverged";
      const aheadBy: number = Number.isInteger(probe.ahead_by) ? probe.ahead_by : -1;
      // Not worth walking: a refusal is certain (not ahead, unreadable, or too many commits), and a thousand lookups would only make it slow.
      const mergeBase: string | null = typeof probe.merge_base_commit?.sha === "string" ? probe.merge_base_commit.sha : null; // guess: the compare answer names its base commit here
      if (relation !== "ahead" || aheadBy < 0 || aheadBy > MAX_RANGE_COMMITS) return { relation, prs: [], aheadBy, commits: [], noPr: [], mergeBase };
      // No `want`: read to the last page, so a list longer than `ahead_by` shows up as a difference instead of being cut off where it would agree.
      // F4, R3-4: every GitHub call of this check is counted (the compare pages, each commit's pull request list, each pull request, review page and permission lookup);
      // past MAX_LOOKUPS the check stops and refuses.
      let lookups = 1; // the compare probe above
      const tick = () => { spend(); if (++lookups > MAX_LOOKUPS) throw new RangeTooLarge(); };
      const listed = await all(cmp, (p) => p.commits, Infinity, tick);
      const commits: string[] = listed.items.map((c) => String(c.sha));
      // A list that is already unsound is refused whatever the pull requests say: no lookups are spent on it.
      if (commitListProblem(live, sha, aheadBy, commits, mergeBase)) return { relation, prs: [], aheadBy, commits, noPr: [], mergeBase };
      // Write access per reviewer, asked once per range check and never kept across checks (a permission can be taken away between two checks).
      const perms = new Map<string, Promise<boolean>>();
      const canWrite = (login: string): Promise<boolean> => {
        if (!perms.has(login)) {
          tick();
          // An error or a 404 means no access proven: the review does not count.
          perms.set(login, gh(`repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`).then((j) => [j?.role_name, j?.permission].some((x) => WRITE_ROLES.includes(x)), () => false));
        }
        return perms.get(login)!;
      };
      const prs = new Map<number, PrInRange>();
      const mergedIntoMain = new Set<number>();
      const noPr: string[] = [];
      for (const sha1 of commits) {
        let covered = false; // a merge commit made by GitHub's "Merge pull request" counts through the PR GitHub links to it (guess; empty fails closed)
        for (const p of (await all(`repos/${repo}/commits/${sha1}/pulls`, (x) => x, Infinity, tick)).items) {
          if (!prs.has(p.number)) {
            tick();
            const full = await gh(`repos/${repo}/pulls/${p.number}`);
            const reviews: any[] = (await all(`repos/${repo}/pulls/${p.number}/reviews`, (x) => x, Infinity, tick)).items;
            const review = await reviewVerdict(reviews, full.user?.login, full.head?.sha, canWrite);
            prs.set(p.number, { number: p.number, title: String(p.title), mergedBy: full.merged_by?.login ?? null, merged: !!full.merged, review });
            if (full.merged && full.base?.ref === "main") mergedIntoMain.add(p.number);
          }
          if (mergedIntoMain.has(p.number)) covered = true;
        }
        if (!covered) noPr.push(sha1);
      }
      return { relation, prs: [...prs.values()], aheadBy, commits, noPr, mergeBase };
    },
    async ci(sha) {
      const { items: runs, first } = await all(`repos/${repo}/commits/${sha}/check-runs`, (j) => j.check_runs);
      // A list shorter than GitHub's own total means a page was not read: not green.
      if (runs.length === 0 || runs.length < (first?.total_count ?? 0) || runs.some((x) => x.status !== "completed")) return "pending";
      return runs.every((x) => ["success", "skipped", "neutral"].includes(x.conclusion)) ? "success" : "failure";
    },
    async changelogDryRun() { return { available: false, uncovered: [] }; },
    run: (argv, env, onLine) => runCommand(r.spawnImpl, argv, env, onLine),
    async gather() { return { pr: null, note: "not available for this repo (no change-log script is known for the backend)" }; },
  };
}
