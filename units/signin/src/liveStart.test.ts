import { describe, expect, it, vi } from "vitest";
import { createLiveStart, sentenceOfStartError, SAVED_SIGN_IN_FROM_TEST, SIGN_OUT_NOT_RECORDED, vaultShortName, type LiveStartCredential, type LiveStartState } from "./liveStart";
import type { AppVaultConfig, AppVaultResult, AppVaultService } from "./appVault";
import type { Transport } from "./transport";
import type { ListedVault } from "./vaults";

const CFG: AppVaultConfig = { represents: "https://types.example.test/base/t/Thing", nameSuffix: "things", storageKey: "app" };
const landing: ListedVault = { vaultId: "https://ann.example.test/vault", name: "ann", modes: ["read", "write"], isLandingVault: true };
const own: ListedVault = { vaultId: "https://annthings.example.test/vault", name: "annthings", modes: ["read", "write"], isLandingVault: false, represents: CFG.represents };
const RESULT: AppVaultResult = { vault: own, vaults: [landing, own], created: false };

/** A promise the test settles by hand. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function credential(restored: string | null, over: Partial<LiveStartCredential> = {}): LiveStartCredential & { invalidate: ReturnType<typeof vi.fn> } {
  return {
    restore: async () => (restored ? { principal: restored } : null),
    getSession: async () => ({ principal: "https://ann.example.test/vault" }),
    authHeaders: async () => ({ Authorization: "DPoP t", DPoP: "p" }),
    invalidate: vi.fn(async () => undefined),
    ...over,
  } as LiveStartCredential & { invalidate: ReturnType<typeof vi.fn> };
}

function fakeService(opens: Array<Promise<AppVaultResult> | (() => Promise<AppVaultResult>)>): AppVaultService & { calls: string[]; reset: ReturnType<typeof vi.fn> } {
  const calls: string[] = [];
  let i = 0;
  return {
    calls,
    open: (principal, onStep) => {
      calls.push(principal);
      onStep?.("listing");
      const next = opens[Math.min(i++, opens.length - 1)]!;
      return typeof next === "function" ? next() : next;
    },
    reset: vi.fn(),
  };
}

function watch(ctl: ReturnType<typeof createLiveStart>) {
  const seen: LiveStartState[] = [];
  ctl.subscribe(() => seen.push(ctl.getState()));
  return seen;
}

describe("createLiveStart stages", () => {
  it("a restored sign-in goes opening, then ready with the vault, the actor and the list", async () => {
    const open = later<AppVaultResult>();
    const svc = fakeService([open.promise]);
    const ctl = createLiveStart({ credential: credential("https://ann.example.test/vault"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    expect(ctl.getState().stage).toBe("opening");
    ctl.start();
    await tick();
    expect(ctl.getState()).toMatchObject({ stage: "opening", step: "listing", principal: "https://ann.example.test/vault", vault: null });
    open.resolve(RESULT);
    await tick();
    const s = ctl.getState();
    expect(s.stage).toBe("ready");
    expect(s.vault).toBe(own);
    expect(s.actor).toBe(landing.vaultId);
    expect(s.vaults).toEqual([landing, own]);
    expect(s.error).toBeNull();
  });

  it("the actor is the app vault when no vault is marked as the landing vault", async () => {
    const svc = fakeService([Promise.resolve({ vault: own, vaults: [own], created: true })]);
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    expect(ctl.getState().actor).toBe(own.vaultId);
  });

  it("nothing to restore shows the sign-in card", async () => {
    const ctl = createLiveStart({ credential: credential(null), idOrigin: "https://id.example.test", vaultConfig: CFG, service: fakeService([]) });
    ctl.start();
    await tick();
    expect(ctl.getState().stage).toBe("signin");
  });

  it("a restore that throws shows the sign-in card", async () => {
    const ctl = createLiveStart({ credential: credential(null, { restore: async () => Promise.reject(new Error("store blocked")) }), idOrigin: "https://id.example.test", vaultConfig: CFG, service: fakeService([]) });
    ctl.start();
    await tick();
    expect(ctl.getState().stage).toBe("signin");
  });

  it("signing in on the card moves signin to opening to ready", async () => {
    const svc = fakeService([Promise.resolve(RESULT)]);
    const ctl = createLiveStart({ credential: credential(null), idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    const seen = watch(ctl);
    ctl.start();
    await tick();
    ctl.signedIn();
    await tick();
    expect(seen.map((s) => s.stage)).toEqual(["signin", "opening", "ready"]);
    expect(svc.calls).toEqual(["https://ann.example.test/vault"]);
  });

  it("an open that fails shows the error sentence, with the platform's own words when it has them", async () => {
    const svc = fakeService([() => Promise.reject(Object.assign(new Error("raw"), { platformMessage: "  The platform is busy.  " }))]);
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    expect(ctl.getState()).toMatchObject({ stage: "error", error: "The platform is busy.", vault: null, principal: "p" });
  });

  it("retry after an error opens again for the same person and can end ready", async () => {
    const svc = fakeService([() => Promise.reject(new Error("Try later.")), Promise.resolve(RESULT)]);
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    const seen = watch(ctl);
    ctl.start();
    await tick();
    expect(ctl.getState().stage).toBe("error");
    ctl.retry();
    expect(ctl.getState()).toMatchObject({ stage: "opening", error: null });
    await tick();
    expect(ctl.getState().stage).toBe("ready");
    expect(svc.calls).toEqual(["p", "p"]);
    expect(seen.map((s) => s.stage)).toEqual(["opening", "error", "opening", "ready"]);
  });

  it("a second failure after retry is an error again", async () => {
    const svc = fakeService([() => Promise.reject(new Error("one")), () => Promise.reject(new Error("two"))]);
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    ctl.retry();
    await tick();
    expect(ctl.getState()).toMatchObject({ stage: "error", error: "two" });
  });

  it("retry does nothing outside the error stage", async () => {
    const svc = fakeService([Promise.resolve(RESULT)]);
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    ctl.retry();
    expect(ctl.getState().stage).toBe("ready");
    expect(svc.calls).toEqual(["p"]);
  });

  it("a failed session read after sign-in is an error, and retry reads it again", async () => {
    let n = 0;
    const cred = credential(null, { getSession: async () => (n++ === 0 ? Promise.reject(new Error("No session yet.")) : { principal: "p" }) });
    const svc = fakeService([Promise.resolve(RESULT)]);
    const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    ctl.signedIn();
    await tick();
    expect(ctl.getState()).toMatchObject({ stage: "error", error: "No session yet." });
    ctl.retry();
    await tick();
    expect(ctl.getState().stage).toBe("ready");
  });

  it("sign-out from ready drops the key, forgets the service and shows the card", async () => {
    const cred = credential("p");
    const svc = fakeService([Promise.resolve(RESULT)]);
    const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    await ctl.signOut();
    expect(cred.invalidate).toHaveBeenCalledWith(true);
    expect(svc.reset).toHaveBeenCalledTimes(1);
    expect(ctl.getState()).toMatchObject({ stage: "signin", vault: null, principal: null, actor: null, vaults: [] });
  });

  it("sign-out from the error stage works too", async () => {
    const cred = credential("p");
    const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, service: fakeService([() => Promise.reject(new Error("x"))]) });
    ctl.start();
    await tick();
    await ctl.signOut();
    expect(ctl.getState().stage).toBe("signin");
  });

  it("an answer that arrives after sign-out is ignored", async () => {
    const open = later<AppVaultResult>();
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: fakeService([open.promise]) });
    ctl.start();
    await tick();
    await ctl.signOut();
    open.resolve(RESULT);
    await tick();
    expect(ctl.getState().stage).toBe("signin");
  });

  it("signing in again after sign-out opens for the new person", async () => {
    let who = "p1";
    const cred = credential("p1", { getSession: async () => ({ principal: who }) });
    const svc = fakeService([Promise.resolve(RESULT)]);
    const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    await ctl.signOut();
    who = "p2";
    ctl.signedIn();
    await tick();
    expect(svc.calls).toEqual(["p1", "p2"]);
    expect(ctl.getState().stage).toBe("ready");
  });

  it("after dispose nothing changes, and start can run again", async () => {
    const open = later<AppVaultResult>();
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, service: fakeService([open.promise]) });
    ctl.start();
    await tick();
    ctl.dispose();
    open.resolve(RESULT);
    await tick();
    expect(ctl.getState().stage).toBe("opening");
    ctl.start();
    await tick();
    expect(ctl.getState().stage).toBe("ready");
  });

  it("the unsubscribe function stops the calls to a listener", async () => {
    const ctl = createLiveStart({ credential: credential(null), idOrigin: "https://id.example.test", vaultConfig: CFG, service: fakeService([]) });
    const fn = vi.fn();
    const off = ctl.subscribe(fn);
    off();
    ctl.start();
    await tick();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("createLiveStart on the real vault service", () => {
  it("lists the vaults with the credential's proof and finds the own vault", async () => {
    const calls: string[] = [];
    const transport: Transport = async (url) => {
      calls.push(url);
      return {
        status: 200,
        json: async () => ({
          vaults: [
            { vaultId: landing.vaultId, name: "ann", modes: ["read", "write"], isLandingVault: true },
            { vaultId: own.vaultId, name: "annthings", modes: ["read", "write"], isLandingVault: false, represents: CFG.represents },
          ],
        }),
      };
    };
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, transport, store: null });
    ctl.start();
    await tick();
    await tick();
    expect(calls[0]).toBe("https://id.example.test/lws/vaults");
    expect(ctl.getState()).toMatchObject({ stage: "ready" });
    expect(ctl.getState().vault?.vaultId).toBe(own.vaultId);
  });

  it("a refused list is an error sentence", async () => {
    const transport: Transport = async () => ({ status: 500, json: async () => ({ message: "The vault list is down." }) });
    const ctl = createLiveStart({ credential: credential("p"), idOrigin: "https://id.example.test", vaultConfig: CFG, transport, store: null });
    ctl.start();
    await tick();
    await tick();
    expect(ctl.getState().stage).toBe("error");
    expect(ctl.getState().error).toBeTruthy();
  });
});

describe("vaultShortName", () => {
  it("prefers the short name, then the name, then the first label of the host", () => {
    expect(vaultShortName({ vaultId: "https://x.example.test/vault", shortName: " ann ", name: "Ann" })).toBe("ann");
    expect(vaultShortName({ vaultId: "https://x.example.test/vault", name: "Ann" })).toBe("Ann");
    expect(vaultShortName({ vaultId: "https://annthings.example.test/vault" })).toBe("annthings");
    expect(vaultShortName({ vaultId: "not a url" })).toBe("not a url");
  });
});

describe("sentenceOfStartError", () => {
  it("uses the platform's words, then the message, then a plain fallback", () => {
    expect(sentenceOfStartError({ platformMessage: " Busy. " })).toBe("Busy.");
    expect(sentenceOfStartError({ platformSentence: "Refused." })).toBe("Refused.");
    expect(sentenceOfStartError(new Error("  Plain.  "))).toBe("Plain.");
    expect(sentenceOfStartError(new Error(""))).toBe("Something went wrong. Try again.");
    expect(sentenceOfStartError("odd")).toBe("Something went wrong. Try again.");
    expect(sentenceOfStartError(null)).toBe("Something went wrong. Try again.");
  });
});

describe("createLiveStart server sign-out", () => {
  const ID = "https://id.example.test";
  const make = (cred: LiveStartCredential, svc = fakeService([Promise.resolve(RESULT)])) => ({ svc, ctl: createLiveStart({ credential: cred, idOrigin: ID, vaultConfig: CFG, service: svc }) });

  it("calls credential.signOut once with the sign-in origin, then clears locally and shows the card", async () => {
    const order: string[] = [];
    const signOut = vi.fn(async () => (order.push("server"), { serverSignedOut: true }));
    const cred = credential("p", { signOut });
    const { ctl, svc } = make(cred);
    (svc.reset as ReturnType<typeof vi.fn>).mockImplementation(() => void order.push("clear"));
    ctl.start();
    await tick();
    await ctl.signOut();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith(ID);
    expect(order).toEqual(["server", "clear"]);
    expect(ctl.getState()).toMatchObject({ stage: "signin", signOutNotice: null, vault: null });
  });

  it("a signOut that rejects still clears locally and says so in a plain sentence", async () => {
    const cred = credential("p", { signOut: vi.fn(async () => Promise.reject(new Error("offline"))) });
    const { ctl, svc } = make(cred);
    ctl.start();
    await tick();
    await ctl.signOut();
    expect(cred.invalidate).toHaveBeenCalledWith(true);
    expect(svc.reset).toHaveBeenCalledTimes(1);
    expect(ctl.getState()).toMatchObject({ stage: "signin", signOutNotice: SIGN_OUT_NOT_RECORDED });
  });

  it("a non-204 answer (serverSignedOut false) clears locally and says so", async () => {
    const { ctl } = make(credential("p", { signOut: async () => ({ serverSignedOut: false }) }));
    ctl.start();
    await tick();
    await ctl.signOut();
    expect(ctl.getState()).toMatchObject({ stage: "signin", signOutNotice: SIGN_OUT_NOT_RECORDED });
  });

  it("the notice goes when the next sign-in opens", async () => {
    const { ctl } = make(credential("p", { signOut: async () => ({ serverSignedOut: false }) }));
    ctl.start();
    await tick();
    await ctl.signOut();
    ctl.signedIn();
    await tick();
    expect(ctl.getState()).toMatchObject({ stage: "ready", signOutNotice: null });
  });

  it("a credential without signOut keeps the old path: invalidate(true), no notice", async () => {
    const cred = credential("p");
    const { ctl } = make(cred);
    ctl.start();
    await tick();
    await ctl.signOut();
    expect(cred.invalidate).toHaveBeenCalledWith(true);
    expect(ctl.getState()).toMatchObject({ stage: "signin", signOutNotice: null });
  });
});

describe("createLiveStart signing-out state and signal", () => {
  const ID = "https://id.example.test";
  it("stage is signing-out and the signal is aborted from the first moment, a fresh signal after", async () => {
    const gate = later<{ serverSignedOut: boolean }>();
    const cred = credential("p", { signOut: () => gate.promise });
    const ctl = createLiveStart({ credential: cred, idOrigin: ID, vaultConfig: CFG, service: fakeService([Promise.resolve(RESULT)]) });
    ctl.start();
    await tick();
    const before = ctl.signal;
    expect(before.aborted).toBe(false);
    const out = ctl.signOut();
    expect(ctl.getState().stage).toBe("signing-out");
    expect(before.aborted).toBe(true);
    expect(ctl.signal.aborted).toBe(true);
    gate.resolve({ serverSignedOut: true });
    await out;
    expect(ctl.getState().stage).toBe("signin");
    expect(ctl.signal.aborted).toBe(false);
    expect(ctl.signal).not.toBe(before);
  });

  it("no read starts after sign-out begins: signedIn, retry and start are ignored until the card shows", async () => {
    const gate = later<{ serverSignedOut: boolean }>();
    const getSession = vi.fn(async () => ({ principal: "p" }));
    const restore = vi.fn(async () => ({ principal: "p" }));
    const cred = credential("p", { signOut: () => gate.promise, getSession, restore });
    const svc = fakeService([() => Promise.reject(new Error("x")), Promise.resolve(RESULT)]);
    const ctl = createLiveStart({ credential: cred, idOrigin: ID, vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    expect(ctl.getState().stage).toBe("error");
    const opens = svc.calls.length;
    const out = ctl.signOut();
    ctl.signedIn();
    ctl.retry();
    ctl.start();
    await tick();
    expect(getSession).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalledTimes(1);
    expect(svc.calls.length).toBe(opens);
    expect(ctl.getState().stage).toBe("signing-out");
    gate.resolve({ serverSignedOut: true });
    await out;
    expect(svc.calls.length).toBe(opens);
  });

  it("an open that answers during sign-out is ignored", async () => {
    const open = later<AppVaultResult>();
    const gate = later<{ serverSignedOut: boolean }>();
    const ctl = createLiveStart({ credential: credential("p", { signOut: () => gate.promise }), idOrigin: ID, vaultConfig: CFG, service: fakeService([open.promise]) });
    ctl.start();
    await tick();
    const out = ctl.signOut();
    open.resolve(RESULT);
    await tick();
    expect(ctl.getState().stage).toBe("signing-out");
    gate.resolve({ serverSignedOut: true });
    await out;
    expect(ctl.getState().stage).toBe("signin");
  });

  it("a second signOut while one runs joins it: one server call", async () => {
    const gate = later<{ serverSignedOut: boolean }>();
    const signOut = vi.fn(() => gate.promise);
    const ctl = createLiveStart({ credential: credential("p", { signOut }), idOrigin: ID, vaultConfig: CFG, service: fakeService([Promise.resolve(RESULT)]) });
    ctl.start();
    await tick();
    const a = ctl.signOut();
    const b = ctl.signOut();
    gate.resolve({ serverSignedOut: true });
    await Promise.all([a, b]);
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe("an untrusted-issuer refusal", () => {
  const refusal = (message: string) => Object.assign(new Error(`refused (HTTP 401): ${message}`), { platformMessage: message, status: 401 });

  it("clears the saved sign-in and shows the card with the one plain line", async () => {
    const cred = credential("https://ann.example.test/vault");
    const svc = fakeService([Promise.reject(refusal("Untrusted token issuer: https://fake.test is not in the trusted-issuer allow-list"))]);
    const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    expect(cred.invalidate).toHaveBeenCalledWith(true);
    expect(ctl.getState()).toMatchObject({ stage: "signin", error: null, signOutNotice: SAVED_SIGN_IN_FROM_TEST });
    expect(SAVED_SIGN_IN_FROM_TEST).toBe("Your saved sign-in was from a test and was removed. Sign in again.");
    expect(svc.reset).toHaveBeenCalled();
  });

  it("after a fresh sign-in in this page the same refusal is the normal error screen, never \"from a test\"", async () => {
    const message = "Untrusted token issuer: https://fake.test is not in the trusted-issuer allow-list";
    for (const where of ["session", "open"] as const) {
      const cred = credential(null, where === "session" ? { getSession: async () => Promise.reject(Object.assign(new Error("401"), { platformSentence: message, status: 401 })) } : {});
      const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, service: fakeService([() => Promise.reject(refusal(message))]) });
      ctl.start();
      await tick();
      ctl.signedIn();
      await tick();
      expect(cred.invalidate).not.toHaveBeenCalled();
      expect(ctl.getState()).toMatchObject({ stage: "error", error: message, signOutNotice: null });
      ctl.retry();
      await tick();
      expect(cred.invalidate).not.toHaveBeenCalled();
      expect(ctl.getState()).toMatchObject({ stage: "error", signOutNotice: null });
    }
  });

  it("any other refusal keeps the error screen and the saved sign-in", async () => {
    const cred = credential("p");
    const svc = fakeService([Promise.reject(refusal("Invalid access token: expired"))]);
    const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, service: svc });
    ctl.start();
    await tick();
    expect(cred.invalidate).not.toHaveBeenCalled();
    expect(ctl.getState()).toMatchObject({ stage: "error", error: "Invalid access token: expired" });
  });
});

// The real vault list path: the status and the sentence reach the start-up as `listVaults` reads them.
describe("which refusals remove a restored sign-in", () => {
  const sentence = (issuer: string) => `Untrusted token issuer: ${issuer} is not in the trusted-issuer allow-list`;

  async function answer(status: number, message: string) {
    const cred = credential("p");
    const transport: Transport = async () => ({ status, json: async () => ({ message }) });
    const ctl = createLiveStart({ credential: cred, idOrigin: "https://id.example.test", vaultConfig: CFG, transport, store: null });
    ctl.start();
    await tick();
    await tick();
    return { cred, state: ctl.getState() };
  }

  it.each(["https://fake.test", "https://test", "https://a.b.test:8443"])("401 naming %s: removed", async (issuer) => {
    const { cred, state } = await answer(401, sentence(issuer));
    expect(cred.invalidate).toHaveBeenCalledWith(true);
    expect(state).toMatchObject({ stage: "signin", signOutNotice: SAVED_SIGN_IN_FROM_TEST });
  });

  it.each([
    [503, sentence("https://fake.test")],
    [403, sentence("https://fake.test")],
    [500, sentence("https://fake.test")],
    [401, sentence("https://gilb.com")],
    [401, sentence("https://fake.test.gilb.com")],
    [401, sentence("https://gilb.com/?x=.test")],
    [401, sentence("https://gilb.com/fake.test")],
    [401, sentence("https://fake.test@gilb.com")],
    [401, sentence("https://nottest")],
    [401, sentence("x")],
    [401, "Untrusted token issuer list is unavailable, try later"],
    [401, "Untrusted token issuers: https://fake.test"],
    [401, `Invalid access token: ${sentence("https://fake.test")}`],
  ])("%s \"%s\": the error screen, and the sign-in stays", async (status, message) => {
    const { cred, state } = await answer(status, message);
    expect(cred.invalidate).not.toHaveBeenCalled();
    expect(state).toMatchObject({ stage: "error", error: message, signOutNotice: null });
  });
});
