/**
 * The `bridge.sign` action (0.4.3, batch 3 step S5): the book that takes a code turn's request to sign a bridge release, makes the card, and carries it through the
 * person's click and second click (a confirm button) to the signing. It is the sibling of the ship book in approvedActions.ts and follows its rules: the agent can only ASK; only a
 * pairing made directly from the ship origin may ask or approve; the click does NOT sign, it opens a challenge (signConfirm.ts) that only the page can answer.
 *
 * Shape of one request: `checking` (the commit is fetched into the bridge's own bare cache and the bytes, the release anchor and the versions are worked out from git
 * objects alone: signCommit.ts prepareSigning; no repository code runs and no worktree is made) -> `ready` (a card) -> approve -> `confirm` (a challenge; nothing runs)
 * -> confirm from the page -> `running` (signNow: the bytes again from the cache, then the key) -> `done` with the result, or `refused`/`declined`/`expired`.
 *
 * This file imports only TYPES: the functions it uses are handed in (`ops`), so the build inlines it after the modules it works with without any link between them, and a
 * test can run it on fakes. It never holds the key or a nonce: the result has the version, the hashes, the key id and the signature file's text.
 */
import { releaseFor, reasonSentence } from "./releaseAuthority.js";
import type { ReleasePairing, ReleaseReason, ReleaseReq, ReleaseWho } from "./releaseAuthority.js";
import crypto from "node:crypto";
import type { SignCommitConfig, ServedBytes, Release, Res } from "./signCommit.js";
import type { SignRes, PinnedUpdateKey, SignedRecord } from "./signer.js";
import type { createConfirmBook } from "./signConfirm.js";

/** The kind name; approvedActions.ts has the exported SIGN_KIND for the registry (a name cannot be exported from both inlined files). */
const SIGN_KIND = "bridge.sign";
/** The one sentence for a computer that cannot sign right now (the local reason goes to the log only). */
export const CANNOT_SIGN = "this computer cannot sign; ask Kai";
/** The projects whose chats may ask for it (the app's own project). */
export const SIGN_PROJECTS: readonly string[] = ["GilbApp"];
const MAX_CALLS_PER_TURN = 20;
const MAX_KEPT = 50;
const SHA40 = /^[0-9a-f]{40}$/;
const REQUEST_ID = /^[0-9a-f]{24}$/;

/** What the book needs from the signing modules; the bridge hands in the real ones, a test hands in fakes. */
export interface SignOps {
  prepareSigning(cfg: SignCommitConfig, a: { branch: string; sha: string; version: string; sha256?: string | undefined }): Promise<Res<{ served: ServedBytes; release: Release; mainVersion: string; liveVersion: string }>>;
  /** At confirm: the commit fetched again, the blobs read again, the bytes rebuilt and the version rules checked again (signCommit.ts recomputeFresh). */
  recomputeFresh(cfg: SignCommitConfig, a: { sha: string; version: string }): Promise<Res<{ served: ServedBytes; mainVersion: string; liveVersion: string }>>;
  signNow: (a: Parameters<typeof import("./signer.js").signNow>[0]) => Promise<SignRes<{ record: SignedRecord }>>;
  keyFileCheck(file: string, o?: { platform?: string | undefined; uid?: number | undefined; home?: string | undefined }): SignRes<{ size: number }>;
  signKindOffered(platform: string): { offered: true } | { offered: false; reason: string };
  checkBranch(b: unknown): string | null;
  checkSha(s: unknown): string | null;
  checkVersionArg(v: unknown): string | null;
  checkSha256(s: unknown): string | null;
  confirmBook: ReturnType<typeof createConfirmBook>;
}

export interface SignBookOptions {
  ops: SignOps;
  /** Where the work happens and how (the two bare caches, remotes, git runner, injector, live address). An empty remote, platform remote, injector hash or live address: not offered. */
  cfg: SignCommitConfig;
  /** The one origin an approving pairing was made from (empty: nobody may ask or approve). */
  shipOrigin: string;
  keyPath: string;
  /** The person's real home: the folders from the key file up to (not including) it must not be links, and must be ours and closed to others. */
  keyHome?: string | undefined;
  /** The bridge's OWN pinned update keys and update origin (written in at build). Empty: not offered. */
  updateKeys: readonly PinnedUpdateKey[];
  updateOrigin: string;
  lockFile: string;
  log?: (s: string) => void;
  now?: () => Date;
  platform?: string;
  ttlMs?: number;
  /** TEST-ONLY: the projects that may ask (replaces SIGN_PROJECTS). */
  projects?: readonly string[];
  newId?: () => string;
  newNonce?: () => string;
  /** Why the state folder may not be used here ("" when it may), as for the ship book. */
  stateProblem?: () => string;
  minBridge?: string | undefined;
  /** TEST-ONLY: the overall signing limit (default signer's 300 s). */
  signTimeoutMs?: number | undefined;
}
/** `sessionId` is the chat turn that ASKED; it is on the card, but approval and confirmation are bound to the pairing (`owner`), the only identity the page has. */
export interface SignSession { projectId: string; sessionId: string; owner: string; pairingOrigin: string | null; pairing?: ReleasePairing; req?: ReleaseReq }
type Status = "checking" | "refused" | "ready" | "confirm" | "running" | "done" | "declined" | "expired";
export interface SignCard {
  requestId: string; kind: string; project: string; session: string;
  branch: string; headSha: string; version: string; sha256: string; sha8: string; size: number; liveVersion: string; mainVersion: string;
  /** The release-match result: SOURCE is the newest bridge build on GilbPlatformCode main, and every file of the package equals that commit's. */
  release: string;
  expiresAt: string; hash: string; buttons: string[];
}
export interface SignResult { requestId: string; kind: string; version: string; sha256: string; headSha: string; keyId: string; sigJson: string; sigJsonSha256: string; verified: true }
interface Action {
  requestId: string; args: { branch: string; sha: string; version: string; sha256?: string };
  projectId: string; sessionId: string; owner: string; status: Status; reason?: string; createdAt: string; exp: number; hash: string; nonce: string; used: boolean;
  served?: ServedBytes; release?: Release; mainVersion?: string; liveVersion?: string; card?: SignCard | undefined; result?: SignResult;
}
export type SignRequestOutcome = { ok: true; requestId: string; status: "pending" } | { ok: false; reason: string; code?: ReleaseReason };
export type SignApproveOutcome = { ok: true; status: "confirm"; challengeId: string; nonce: string; notBefore: number; expiresAt: number; sha8: string } | { ok: false; status: number; error: string; code?: ReleaseReason };
export type SignConfirmOutcome = { ok: true; status: "running" } | { ok: false; status: number; error: string; code?: ReleaseReason };

const sha256Hex = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const eq = (a: string, b: string) => crypto.timingSafeEqual(crypto.createHash("sha256").update(a).digest(), crypto.createHash("sha256").update(b).digest());
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export function createSignBook(o: SignBookOptions) {
  const { ops, cfg } = o;
  const now = o.now ?? (() => new Date());
  const log = o.log ?? (() => {});
  const platform = o.platform ?? process.platform;
  const ttl = o.ttlMs ?? 10 * 60 * 1000;
  const newId = o.newId ?? (() => crypto.randomBytes(12).toString("hex"));
  const actions = new Map<string, Action>();
  const calls = new Map<string, number>();
  const work = new Map<string, Promise<unknown>>();

  /** Why this computer cannot sign right now, or "": the build gave no origin, keys, repository, platform repository, injector hash or live address; not macOS; the state folder is writable by a turn; or the key file fails the file checks. Asked afresh each time; the answer to a caller is always CANNOT_SIGN. */
  function problem(): string {
    if (!o.shipOrigin) return "no ship origin is set in this build";
    if (!o.updateOrigin || o.updateKeys.length === 0) return "this build has no update origin or pinned update keys";
    if (!cfg.remote) return "no app repository address is set";
    if (!cfg.platformRemote) return "no GilbPlatformCode address is set";
    if (!cfg.injector.sha256) return "this build has no injector hash";
    if (!cfg.gitPath) return "no trusted git (/usr/bin/git, owned by root and not writable by others) was found";
    if (!cfg.liveSigUrl) return "no live signature address is set";
    const k = ops.signKindOffered(platform);
    if (!k.offered) return k.reason;
    const sp = o.stateProblem?.() ?? "";
    if (sp) return `state-folder: ${sp}`;
    const f = ops.keyFileCheck(o.keyPath, { platform, home: o.keyHome });
    return f.ok ? "" : `signing key: ${f.reason}`;
  }
  const cannot = (why: string, where: string): string => { log(`bridge.sign refused (${where}): ${why}`); return CANNOT_SIGN; };

  /** Ends a request: sets the state. Nothing is left on disk per request (the caches are shared). */
  function end(a: Action, status: Status, reason?: string): void {
    a.status = status;
    if (reason) a.reason = reason;
    a.card = status === "done" ? a.card : undefined;
  }
  function sweep(): void {
    const t = now().getTime();
    for (const a of actions.values()) {
      if ((a.status === "ready" || a.status === "checking") && t > a.exp) end(a, "expired", "The request expired.");
      // A challenge nobody answered in time has ended in the confirm book; the request ends with it (no second challenge).
      if (a.status === "confirm" && ops.confirmBook.status(a.requestId).state === "ended") end(a, "refused", ops.confirmBook.status(a.requestId).reason ?? "The confirmation did not happen in time; ask again.");
    }
    while (actions.size > MAX_KEPT) {
      const old = [...actions.values()].find((a) => a.status !== "running" && a.status !== "ready" && a.status !== "checking" && a.status !== "confirm");
      if (!old) break;
      actions.delete(old.requestId); ops.confirmBook.close(old.requestId);
    }
  }

  /** Runs the signing of a confirmed request in the background: the bytes again from the cache, then the key; the result (or the refusal) lands on the request. */
  function startSigning(a: Action): void {
    a.status = "running";
    const served = a.served!;
    work.set(a.requestId, (async () => {
        try {
          const s = await ops.signNow({
            lockFile: o.lockFile, keyPath: o.keyPath, updateKeys: o.updateKeys, origin: o.updateOrigin, card: served, timeoutMs: o.signTimeoutMs, minBridge: o.minBridge,
            recompute: async () => {
              // Everything again from the sources: the hash, size and version AND the two versions must be the ones the person approved, or nothing is signed.
              const r = await ops.recomputeFresh(cfg, { sha: a.args.sha, version: a.args.version });
              if (!r.ok) return r;
              if (r.mainVersion !== a.mainVersion || r.liveVersion !== a.liveVersion) return { ok: false as const, reason: "the versions changed after the card was made; ask again" };
              return { ok: true as const, served: r.served };
            }, platform, home: o.keyHome, ...(o.now ? { now: o.now() } : {}),
          });
          // A reason that speaks of the key or the state files goes to the log only; the chat is told it was refused, nothing more.
          if (!s.ok) { end(a, "refused", `${s.secret ? "the signing could not be completed" : s.reason} (nothing was signed)`); log(`bridge.sign: not signed: ${s.reason}`); return; }
          const text = `${JSON.stringify(s.record, null, 2)}\n`;
          a.result = { requestId: a.requestId, kind: SIGN_KIND, version: s.record.version, sha256: s.record.sha256, headSha: a.args.sha, keyId: s.record.keyId, sigJson: text, sigJsonSha256: sha256Hex(text), verified: true };
          // The audit line: what was signed and by which key id; never key material.
          log(`bridge.sign: signed bridge ${s.record.version} sha256 ${s.record.sha256.slice(0, 12)} from ${a.args.sha.slice(0, 12)} with key ${s.record.keyId} for pairing ${sha256Hex(a.owner).slice(0, 8)}`);
          end(a, "done");
        } catch (e) {
          end(a, "refused", "signing failed (nothing was signed)");
          log(`bridge.sign: signing failed: ${(e as Error).message}`);
        }
      })());
  }

  return {
    /** Is signing possible on this computer right now? (for the tool list) */
    offered(): boolean { return problem() === ""; },
    /** Does this book know that request id (so the shared routes can send it here)? */
    has(requestId: unknown): boolean { return typeof requestId === "string" && actions.has(requestId); },

    /** The request tool: only asks. Strict arguments, the same approver rule as a ship (the pairing's real origin is the ship origin), then the fetch and the bytes are made after this answers. */
    request(args: unknown, s: SignSession, callId: string): SignRequestOutcome {
      const made = (calls.get(callId) ?? 0) + 1;
      if (calls.size >= 1000 && !calls.has(callId)) calls.delete(calls.keys().next().value as string);
      calls.set(callId, made);
      if (made > MAX_CALLS_PER_TURN) return { ok: false, reason: `too many action requests in this turn (at most ${MAX_CALLS_PER_TURN}).` };
      // B23: only a pairing that may approve may ask (a relay pairing needs its proof; one saved by an older bridge cannot give it). Ownership is true by construction here.
      const why = problem();
      const auth = releaseFor(s, o.shipOrigin ?? "", { keyHolder: why === "", ownsSession: true });
      if (!auth.ok) {
        if (auth.reason === "not-key-holder") return { ok: false, reason: cannot(why, "request"), code: auth.reason };
        log(`bridge.sign request refused (${auth.reason}): this pairing may not ask.`);
        return { ok: false, reason: auth.reason === "origin" ? "this pairing may not approve a signing, so it may not ask for one." : reasonSentence(auth.reason, "ask for a signing"), ...(auth.reason ? { code: auth.reason } : {}) };
      }
      if (!(o.projects ?? SIGN_PROJECTS).includes(s.projectId)) return { ok: false, reason: `a chat in project ${JSON.stringify(s.projectId)} may not request ${SIGN_KIND}.` };
      const a0 = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : null;
      const keys = a0 ? Object.keys(a0) : [];
      const need = ["branch", "sha", "version"];
      if (!a0 || need.some((k) => !keys.includes(k)) || keys.some((k) => ![...need, "sha256"].includes(k))) return { ok: false, reason: "the arguments must be exactly: branch, sha, version (and optionally sha256)." };
      const bad = ops.checkBranch(a0.branch) ?? ops.checkSha(a0.sha) ?? ops.checkVersionArg(a0.version) ?? (a0.sha256 === undefined ? null : ops.checkSha256(a0.sha256));
      if (bad) return { ok: false, reason: bad };
      sweep();
      for (const x of actions.values()) if (["ready", "checking", "confirm", "running"].includes(x.status) && x.projectId === s.projectId) return { ok: false, reason: "another signing request is already waiting or running for this project." };
      const requestId = newId();
      const a: Action = {
        requestId, args: { branch: a0.branch as string, sha: a0.sha as string, version: a0.version as string, ...(a0.sha256 !== undefined ? { sha256: a0.sha256 as string } : {}) },
        projectId: s.projectId, sessionId: s.sessionId, owner: s.owner, status: "checking", createdAt: now().toISOString(), exp: now().getTime() + ttl, hash: "",
        nonce: (o.newNonce ?? (() => crypto.randomBytes(32).toString("hex")))(), used: false,
      };
      actions.set(requestId, a);
      work.set(requestId, (async () => {
        let r: Awaited<ReturnType<SignOps["prepareSigning"]>>;
        try { r = await ops.prepareSigning(cfg, { branch: a.args.branch, sha: a.args.sha, version: a.args.version, sha256: a.args.sha256 }); }
        catch (e) { r = { ok: false, reason: `the check could not run: ${(e as Error).message}` }; }
        if (a.status !== "checking") return; // cancelled or expired while the checks ran: that stands
        if (!r.ok) { a.status = "refused"; a.reason = r.reason; return; }
        a.served = r.served; a.release = r.release; a.mainVersion = r.mainVersion; a.liveVersion = r.liveVersion;
        a.exp = now().getTime() + ttl;
        // The hash binds the card to this request, this session, the commit, the version and the bridge's own hash of the bytes, with a one-use nonce.
        a.hash = sha256Hex(canon({ kind: SIGN_KIND, args: a.args, project: a.projectId, session: a.sessionId, head: a.args.sha, version: a.args.version, sha256: r.served.sha256, size: r.served.size, main: r.mainVersion, live: r.liveVersion, release: r.release.platformCommit, nonce: a.nonce, exp: a.exp }));
        a.card = {
          requestId, kind: SIGN_KIND, project: a.projectId, session: a.sessionId, branch: a.args.branch, headSha: a.args.sha.slice(0, 12), version: a.args.version,
          sha256: r.served.sha256, sha8: r.served.sha256.slice(0, 8), size: r.served.size, liveVersion: r.liveVersion, mainVersion: r.mainVersion,
          release: `SOURCE ${r.release.platformCommit.slice(0, 12)} is the newest bridge build on GilbPlatformCode main (${a.args.version}); all ${r.release.files} files of the vendored package equal that commit's`,
          expiresAt: new Date(a.exp).toISOString(), hash: a.hash, buttons: ["Yes, sign", "No"],
        };
        a.status = "ready";
      })());
      return { ok: true, requestId, status: "pending" };
    },

    /** TEST/INTERNAL: resolves when a request's checks (or run) have finished. */
    async settled(requestId?: string): Promise<void> {
      if (requestId) await work.get(requestId);
    },

    /** What `action_status` shows: the state and, at the end, the result. Never a nonce or the hash. Only the session's own owner sees it. */
    status(requestId: unknown, owner: string): { status: Status | "unknown"; reason?: string; result?: SignResult } {
      sweep();
      const a = typeof requestId === "string" ? actions.get(requestId) : undefined;
      if (!a || a.owner !== owner) return { status: "unknown" };
      return { status: a.status, ...(a.reason ? { reason: a.reason } : {}), ...(a.result ? { result: a.result } : {}) };
    },
    /** The cards of this owner's requests that are ready, confirming, running or done: what the app shows. */
    cards(owner: string): { card: SignCard; status: Status; result?: SignResult }[] {
      sweep();
      return [...actions.values()].filter((a) => a.owner === owner && a.card && ["ready", "confirm", "running", "done"].includes(a.status)).map((a) => ({ card: a.card!, status: a.status, ...(a.result ? { result: a.result } : {}) }));
    },

    /**
     * The person's click. Checks in order: this computer can sign, the pairing's origin is the ship origin, the pairing owns the request, it is ready and unexpired and
     * unused, the hash is the one shown, and no other signing is under way. It does NOT sign: it opens the challenge (the page shows the nonce's request and the first 8 hex
     * of the hash, and the page sends those 8 back with the nonce when the person clicks its confirm button). The hash is spent here.
     */
    async approve(requestId: unknown, hash: unknown, who: ReleaseWho): Promise<SignApproveOutcome> {
      sweep();
      const a = typeof requestId === "string" && REQUEST_ID.test(requestId) ? actions.get(requestId) : undefined;
      const why = problem();
      const auth = releaseFor(who, o.shipOrigin ?? "", { keyHolder: why === "", ownsSession: a !== undefined && a.owner === who.owner });
      if (!auth.ok) {
        if (auth.reason === "not-key-holder") return { ok: false, status: 403, error: cannot(why, "approval"), code: auth.reason };
        log(`bridge.sign approval refused (${auth.reason}).`);
        if (auth.reason === "not-owner") return { ok: false, status: 404, error: "No such pending request.", code: auth.reason };
        return { ok: false, status: 403, error: "This page may not approve a signing.", ...(auth.reason ? { code: auth.reason } : {}) };
      }
      if (!a) return { ok: false, status: 404, error: "No such pending request." };
      if (a.status === "expired") return { ok: false, status: 410, error: "The request expired. Ask again." };
      if (a.status !== "ready" || a.used || !a.card || !a.served) return { ok: false, status: a.status === "checking" ? 409 : 404, error: a.status === "checking" ? "The checks have not finished yet." : "No such pending request." };
      if (typeof hash !== "string" || !eq(a.hash, hash)) return { ok: false, status: 409, error: "The request is not the one that was shown." };
      for (const x of actions.values()) if (x.status === "confirm" || x.status === "running") return { ok: false, status: 409, error: "Another signing is under way." };
      a.used = true;
      ops.confirmBook.open(a.requestId, a.served.sha256);
      const ch = ops.confirmBook.approve(a.requestId, { pairingId: who.owner });
      if (!ch.ok) { end(a, "refused", ch.reason); return { ok: false, status: 409, error: ch.reason }; }
      a.status = "confirm";
      return { ok: true, status: "confirm", challengeId: ch.challengeId, nonce: ch.nonce, notBefore: ch.notBefore, expiresAt: ch.expiresAt, sha8: a.served.sha256.slice(0, 8) };
    },

    /**
     * The second click (the confirm button). `channel` is set by the route that calls this ("page"); no chat tool reaches it, and the confirm book refuses anything else. Any failure
     * ENDS the request (no second challenge). A pass runs the signing (the bytes again, then the key) and the result is read with status.
     */
    async confirm(requestId: unknown, challengeId: unknown, nonce: unknown, sha8: unknown, who: ReleaseWho, channel: string): Promise<SignConfirmOutcome> {
      sweep();
      const a = typeof requestId === "string" && REQUEST_ID.test(requestId) ? actions.get(requestId) : undefined;
      // The second step is proven on its own request, and by the same pairing that made the first (ownership is the pairing's key).
      const auth = releaseFor(who, o.shipOrigin ?? "", { keyHolder: problem() === "", ownsSession: a !== undefined && a.owner === who.owner });
      if (!auth.ok) {
        log(`bridge.sign confirmation refused (${auth.reason}).`);
        if (auth.reason === "not-owner") return { ok: false, status: 404, error: "No such pending request.", code: auth.reason };
        return { ok: false, status: 403, error: "This page may not confirm a signing.", ...(auth.reason ? { code: auth.reason } : {}) };
      }
      if (!a) return { ok: false, status: 404, error: "No such pending request." };
      if (a.status !== "confirm" || !a.served) return { ok: false, status: 409, error: "No confirmation is waiting for this request." };
      const r = ops.confirmBook.confirm(a.requestId, String(challengeId), String(nonce), String(sha8), { pairingId: who.owner, channel });
      if (!r.ok) { end(a, "refused", `${r.reason} (the request ended; a new request is needed)`); log(`bridge.sign confirmation refused: ${r.reason}`); return { ok: false, status: 403, error: r.reason }; }
      startSigning(a);
      return { ok: true, status: "running" };
    },

    /** The person's "no", or a cancel of a request still being checked (its owner only). */
    decline(requestId: unknown, owner: string): boolean {
      const a = typeof requestId === "string" ? actions.get(requestId) : undefined;
      if (!a || a.owner !== owner || (a.status !== "ready" && a.status !== "checking" && a.status !== "confirm")) return false;
      a.used = true;
      ops.confirmBook.close(a.requestId);
      end(a, "declined");
      return true;
    },
    /** The turn that asked is over: its call count is dropped. */
    endTurn(callId: string): void { calls.delete(callId); },
  };
}
