// Two tabs on one stored sign-in: a refusal in one tab removes only the sign-in that was refused.
// The real SessionCredential on a memory store; the vault service is a stand-in.
import { describe, expect, it } from "vitest";
import type { AppVaultResult, AppVaultService } from "./appVault";
import { generateDpopKeyPair } from "./dpop";
import { createLiveStart, SAVED_SIGN_IN_FROM_TEST, type LiveStartCredential } from "./liveStart";
import { isStoredSession, recordIsCurrent, SessionCredential, STORED_SESSION_VERSION, type SessionSlot, type SessionStore, type StoredSession } from "./session";

const NOW = 1_700_000_000_000;
const REFUSED = Object.assign(new Error("refused"), { status: 401, platformMessage: "Untrusted token issuer: https://fake.test is not in the trusted-issuer allow-list" });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 20; i++) await tick();
};

function memory() {
  let slot: SessionSlot | null = null;
  const store: SessionStore = {
    load: async () => slot,
    save: async (s) => void (slot = s),
    saveIfCurrent: async (s, expect) => (recordIsCurrent(slot, expect) ? ((slot = s), true) : false),
    clearIfCurrent: async (expect) => (recordIsCurrent(slot, expect) ? ((slot = null), true) : false),
    clear: async () => void (slot = null),
  };
  return { store, peek: () => slot };
}

const jwt = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ exp: NOW / 1000 + 3600 })).toString("base64url")}.sig`;
const session = (principal: string) => ({ principal, vault: null, vaults: [] });

async function oldSignIn(principal: string): Promise<StoredSession> {
  const key = await generateDpopKeyPair();
  const publicKey = await crypto.subtle.importKey("jwk", key.publicJwk, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", publicKey);
  return { version: STORED_SESSION_VERSION, publicKeyId: `${jwk.x}.${jwk.y}`, keyPair: { publicKey, privateKey: key.privateKey }, accessToken: jwt, expiresAt: NOW + 3_600_000, session: session(principal) };
}

/** A tab: its own credential on the shared store, and vault opens the test settles by hand. */
function tab(store: SessionStore) {
  const credential = new SessionCredential({ store, now: () => NOW });
  const opens: Array<{ principal: string; refuse(): void; ready(): void }> = [];
  const vault = { vaultId: "https://ann.example.test/vault", modes: ["read", "write"], isLandingVault: true } as AppVaultResult["vault"];
  const service: AppVaultService = {
    open: (principal) =>
      new Promise((resolve, reject) => {
        opens.push({ principal, refuse: () => reject(REFUSED), ready: () => resolve({ vault, vaults: [vault], created: false }) });
      }),
    reset: () => undefined,
  };
  const ctl = createLiveStart({ credential, idOrigin: "https://id.example.test", vaultConfig: { represents: "https://types.example.test/base/t/Thing", nameSuffix: "things", storageKey: "app" }, service });
  return { credential, ctl, opens };
}

describe("two tabs", () => {
  it("a late refusal leaves the sign-in another tab stored since, and starts again with it", async () => {
    const mem = memory();
    await mem.store.save(await oldSignIn("old"));
    const a = tab(mem.store);
    const b = tab(mem.store);
    a.ctl.start();
    b.ctl.start();
    await settle();

    b.opens[0]!.refuse();
    await settle();
    expect(b.ctl.getState()).toMatchObject({ stage: "signin", signOutNotice: SAVED_SIGN_IN_FROM_TEST });
    await b.credential.ensurePublicJwk(); // as signInWithCode does before the token is adopted
    await b.credential.adopt(jwt, session("new"));
    await settle();
    const fresh = mem.peek();
    expect(isStoredSession(fresh)).toBe(true);

    a.opens[0]!.refuse();
    await settle();
    expect(mem.peek()).toEqual(fresh);
    expect(a.opens.map((o) => o.principal)).toEqual(["old", "new"]);
    a.opens[1]!.ready();
    await settle();
    expect(a.ctl.getState()).toMatchObject({ stage: "ready", principal: "new", signOutNotice: null });
  });

  it("a refused sign-in that is still the stored one is removed, with no signed-out marker", async () => {
    const mem = memory();
    await mem.store.save(await oldSignIn("old"));
    const a = tab(mem.store);
    a.ctl.start();
    await settle();
    a.opens[0]!.refuse();
    await settle();
    expect(mem.peek()).toBeNull();
    expect(await a.credential.restore()).toBeNull();
  });

  it("the credential keeps a sign-in it did not read from the store", async () => {
    const mem = memory();
    const credential = new SessionCredential({ store: mem.store, now: () => NOW });
    await credential.ensurePublicJwk();
    await credential.adopt(jwt, session("new"));
    await settle();
    expect(await credential.discardRestored()).toBe("kept");
    expect(isStoredSession(mem.peek())).toBe(true);
    expect((await credential.getSession()).principal).toBe("new");
  });

  it("starts again once only: a second \"replaced\" is the error screen", async () => {
    let restores = 0;
    const credential = {
      restore: async () => (restores++, { principal: "p" }),
      getSession: async () => ({ principal: "p" }),
      authHeaders: async () => ({ Authorization: "DPoP t", DPoP: "p" }),
      invalidate: async () => undefined,
      discardRestored: async () => "replaced" as const,
    } satisfies LiveStartCredential;
    const service: AppVaultService = { open: () => Promise.reject(REFUSED), reset: () => undefined };
    const ctl = createLiveStart({ credential, idOrigin: "https://id.example.test", vaultConfig: { represents: "https://types.example.test/base/t/Thing", nameSuffix: "things", storageKey: "app" }, service });
    ctl.start();
    await settle();
    expect(restores).toBe(2);
    expect(ctl.getState()).toMatchObject({ stage: "error", signOutNotice: null });
  });
});
