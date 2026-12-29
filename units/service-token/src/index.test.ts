/** The part with fake settings: what it refuses before any call, and how the session credential is asked. */
import { SessionCredential } from "@kaigilb/gilbplatformcode-signin/session";
import { describe, expect, it, vi } from "vitest";
import { b64urlEncode, KeyCache, type PlatformKey } from "@kaigilb/gilbplatformcode-platform-jwt";
import { serviceSigner, sessionProofSource, type ServiceSettings } from "./index";

const settings: ServiceSettings = {
  idOrigin: "https://id.example.test",
  issuer: "https://id.example.test/auth",
  serviceId: "svc",
  address: "https://service.example.test",
  keys: new KeyCache(async () => []),
  errors: { refused: (status, message) => new Error(`${status} ${message}`), tradeRefused: (said) => new Error(String(said)) },
  sentences: {
    noService: "No depot named.",
    otherService: "Wrong depot.",
    otherAddress: "Wrong depot address.",
    lookupFailed: (status) => `The sign-in service could not name the service (HTTP ${status}). Nothing was sent.`,
    tradeIncomplete: "Half a ticket.",
    otherUrl: "Not the depot's door.",
    signInChanged: "Another driver.",
  },
};
const source = { signInHeaders: vi.fn(async () => ({ Authorization: "DPoP t", DPoP: "p" })), exchangeProof: vi.fn(), headersFor: vi.fn() };

describe("serviceSigner", () => {
  // Spec: Dev.Guide.OutsideServices — the host's settings are needed; none has a default.
  // Wrong reading: a setting left empty takes a default, or fails only at the first call.
  it.each(["idOrigin", "issuer", "serviceId", "address"] as const)("names a missing %s", (name) => {
    expect(() => serviceSigner(source, { ...settings, [name]: "" })).toThrow(name);
  });

  // Spec: Dev.Guide.OutsideServices — the host's sentences are needed too.
  // Wrong reading: an empty sentence is accepted and the person is shown an empty refusal.
  it.each(["noService", "otherService", "otherAddress", "lookupFailed", "tradeIncomplete", "otherUrl", "signInChanged"] as const)("names a missing sentence %s", (name) => {
    expect(() => serviceSigner(source, { ...settings, sentences: { ...settings.sentences, [name]: "" } })).toThrow(`sentences.${name}`);
  });

  // Spec: Dev.Guide.OutsideServices — a refusal says what the host wrote.
  // Wrong reading: the part shows words of its own for a failed lookup, not the host's sentence.
  it("refuses in the host's own words", async () => {
    const fetcher = vi.fn(async () => new Response("", { status: 404 }));
    const sentences = { ...settings.sentences, lookupFailed: (status: number) => `No depot (${status}).` };
    await expect(serviceSigner(source, { ...settings, sentences, fetcher })("GET", "https://service.example.test/x")).rejects.toThrow("404 No depot (404).");
  });

  // Spec: Dev.Guide.OutsideServices — the lookup is asked of the host's origin, with no credential; a refusal is the host's error, and nothing is traded or signed.
  // Wrong reading: the lookup follows a redirect or sends the person's credential, or the trade goes on after a refused lookup.
  it("asks the host's origin and throws the host's error on a refusal", async () => {
    const fetcher = vi.fn(async () => new Response("", { status: 503 }));
    await expect(serviceSigner(source, { ...settings, fetcher })("GET", "https://service.example.test/x")).rejects.toThrow("503 The sign-in service could not name the service (HTTP 503). Nothing was sent.");
    expect(fetcher).toHaveBeenCalledWith("https://id.example.test/base/service/svc", { redirect: "error", credentials: "omit", signal: expect.any(AbortSignal) });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(source.exchangeProof).not.toHaveBeenCalled();
    expect(source.headersFor).not.toHaveBeenCalled();
  });
});

describe("sessionProofSource", () => {
  // Spec: Dev.Guide.OutsideServices — the trade's proof has no `ath`; a call's proof is for that token.
  // Wrong reading: one kind of proof serves both, so the trade's proof is made like a call's.
  it("asks the credential for each kind of proof", async () => {
    const credential = { authHeaders: vi.fn(), proofWithoutToken: vi.fn(), proofHeadersFor: vi.fn() };
    const s = sessionProofSource(credential);
    await s.signInHeaders("POST", "u");
    await s.exchangeProof("POST", "u");
    await s.headersFor("GET", "u", "t");
    expect(credential.authHeaders).toHaveBeenCalledWith("POST", "u");
    expect(credential.proofWithoutToken).toHaveBeenCalledWith("POST", "u");
    expect(credential.proofHeadersFor).toHaveBeenCalledWith("GET", "u", "t");
  });
});

const SERVICE = "https://service.example.test/api";
const NOW = Date.parse("2026-01-01T00:00:00.000Z");

/** A platform that signs the lookup answer and trades any sign-in token, and a source whose sign-in the test changes. */
async function rig(expiresIn = "300") {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const key: PlatformKey = { kty: "EC", crv: "P-256", x: jwk.x ?? "", y: jwk.y ?? "", kid: "k1" };
  const part = (v: unknown) => b64urlEncode(new TextEncoder().encode(JSON.stringify(v)));
  const input = `${part({ alg: "ES256", typ: "outside-service+jwt", kid: "k1" })}.${part({ iss: settings.issuer, exp: NOW / 1000 + 10_000, service: { id: "svc", address: SERVICE } })}`;
  const lookup = `${input}.${b64urlEncode(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(input)))}`;
  const state = { signIn: "alice", time: NOW, onSign: () => {}, lookup: async () => {}, trade: (async (answer: () => Response) => answer()) as (answer: () => Response, init: RequestInit) => Promise<Response> };
  const trades: RequestInit[] = [];
  const fetcher = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    if (String(url).includes("/base/service/")) {
      await state.lookup();
      return new Response(lookup);
    }
    trades.push(init);
    const body = `{"access_token":"for-${new URLSearchParams(String(init.body)).get("subject_token")}-${trades.length}","expires_in":${expiresIn}}`;
    return state.trade(() => new Response(body), init);
  });
  const source = {
    signInHeaders: vi.fn(async () => ({ Authorization: `DPoP ${state.signIn}`, DPoP: "p" })),
    exchangeProof: async () => "proof",
    headersFor: vi.fn(async (_method: string, _url: string, token: string) => {
      state.onSign();
      return { Authorization: `DPoP ${token}`, DPoP: "p" };
    }),
  };
  const keys = new KeyCache(async () => [key], () => state.time);
  const sign = serviceSigner(source, { ...settings, address: SERVICE, keys, fetcher, now: () => state.time });
  const call = () => sign("POST", `${SERVICE}/x`).then((h) => h.Authorization?.replace("DPoP ", ""), (e: unknown) => (e instanceof Error ? `refused: ${e.message}` : "other"));
  /** Makes each trade from now on wait for its own release, which the returned list holds in the order of the trades. */
  const holdTrades = () => {
    const releases: (() => void)[] = [];
    state.trade = (answer) => new Promise((done) => releases.push(() => done(answer())));
    return releases;
  };
  /** Makes each lookup from now on wait for its own release, which the returned list holds in the order of the lookups. */
  const holdLookups = () => {
    const releases: (() => void)[] = [];
    state.lookup = () => new Promise((done) => releases.push(done));
    return releases;
  };
  return { state, sign, call, trades, source, keys, fetcher, holdTrades, holdLookups };
}

describe("a service token belongs to one sign-in", () => {
  // Spec: Dev.Guide.OutsideServices part 11 — forget the token when the person signs out.
  // Wrong reading: the held token is kept per signer, so the next person is given the first one's token.
  it("is not used after another person signs in", async () => {
    const r = await rig();
    expect(await r.call()).toBe("for-alice-1");
    r.state.signIn = "bob";
    expect(await r.call()).toBe("for-bob-2");
  });

  it("trades once for parallel first calls, and once more for a renewed sign-in token", async () => {
    const r = await rig();
    expect(await Promise.all([r.call(), r.call(), r.call()])).toEqual(["for-alice-1", "for-alice-1", "for-alice-1"]);
    r.state.signIn = "alice-renewed";
    expect(await Promise.all([r.call(), r.call(), r.call()])).toEqual(["for-alice-renewed-2", "for-alice-renewed-2", "for-alice-renewed-2"]);
    expect(r.trades).toHaveLength(2);
  });

  it("does not join another sign-in's running trade, and an old trade that ends late does not replace the newer token", async () => {
    const r = await rig();
    const releases = r.holdTrades();
    const alice = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    r.state.signIn = "bob";
    const bob = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[1]?.();
    expect(await bob).toBe("for-bob-2");
    releases[0]?.();
    expect(await alice).toBe("refused: 0 Another driver.");
    expect(await r.call()).toBe("for-bob-2");
    expect(r.trades).toHaveLength(2);
  });

  // Spec: Dev.Guide.OutsideServices part 11 — a call never goes out as another person than the one it started under.
  // Wrong reading: the sign-in is read again after the lookup and whoever is signed in then is traded for.
  it("refuses a first call whose sign-in changed during the lookup, and trades nothing", async () => {
    const r = await rig();
    const releases = r.holdLookups();
    const alice = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    r.state.signIn = "bob";
    releases[0]?.();
    expect(await alice).toBe("refused: 0 Another driver.");
    expect(r.trades).toHaveLength(0);
    expect(r.source.headersFor).not.toHaveBeenCalled();
    r.state.lookup = async () => {};
    expect(await r.call()).toBe("for-bob-1");
  });

  it("keeps two calls apart when the person changes between them during the first lookup", async () => {
    const r = await rig();
    const releases = r.holdLookups();
    const alice = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    r.state.signIn = "bob";
    const bob = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[1]?.();
    expect(await bob).toBe("for-bob-1");
    releases[0]?.();
    expect(await alice).toBe("refused: 0 Another driver.");
    expect(r.trades).toHaveLength(1);
    expect(await r.call()).toBe("for-bob-1");
  });

  it("refuses a call whose sign-in changed during the trade, and trades anew for the next person", async () => {
    const r = await rig();
    const releases = r.holdTrades();
    const alice = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    r.state.signIn = "bob";
    releases[0]?.();
    expect(await alice).toBe("refused: 0 Another driver.");
    expect(new URLSearchParams(String(r.trades[0]?.body)).get("subject_token")).toBe("alice");
    r.state.trade = async (answer) => answer();
    expect(await r.call()).toBe("for-bob-2");
  });

  it("makes one lookup for parallel first calls", async () => {
    const r = await rig();
    await Promise.all([r.call(), r.call(), r.call()]);
    expect(r.fetcher.mock.calls.filter(([url]) => String(url).includes("/base/service/"))).toHaveLength(1);
  });

  // Spec: Dev.Guide.OutsideServices part 11 — a call never goes out as another person than the one it started under.
  // Wrong reading: the sign-in token is read again for the trade, so a person who signed in right after the start is traded for.
  it("never trades for a sign-in that changed right after the first read", async () => {
    const r = await rig();
    r.source.signInHeaders.mockImplementationOnce(async () => {
      r.state.signIn = "bob";
      return { Authorization: "DPoP alice", DPoP: "p" };
    });
    expect(await r.call()).toBe("refused: 0 Another driver.");
    expect(r.trades).toHaveLength(0);
  });

  // Spec: Dev.Guide.OutsideServices part 11 — a running lookup and trade belong to one sign-in.
  // Wrong reading: any run that ends clears the running run, so the next call of the newer person starts a second trade.
  it("still joins the newer running trade after an older one has ended", async () => {
    const r = await rig();
    const releases = r.holdTrades();
    const alice = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(1));
    r.state.signIn = "bob";
    const bob = r.call();
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases[0]?.();
    expect(await alice).toBe("refused: 0 Another driver.");
    // a trade started from here on is answered at once, so a second one shows in the answer instead of hanging
    r.state.trade = async (answer) => answer();
    const again = r.call();
    releases[1]?.();
    expect(await Promise.all([bob, again])).toEqual(["for-bob-2", "for-bob-2"]);
    expect(r.trades).toHaveLength(2);
  });

  it("refuses a call whose sign-in changed while it was signed", async () => {
    const r = await rig();
    r.state.onSign = () => (r.state.signIn = "bob");
    expect(await r.call()).toBe("refused: 0 Another driver.");
  });
});

describe("the trade's limits", () => {
  // Spec: Dev.Guide.OutsideServices part 4 — the trade holds the sign-in token and follows no redirect.
  // Wrong reading: the trade keeps fetch's defaults, which follow a redirect and set no time limit.
  it("asks the trade to follow no redirect and to end after 15 s", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout");
    const r = await rig();
    await r.call();
    expect(r.trades[0]).toMatchObject({ redirect: "error", credentials: "omit", signal: expect.any(AbortSignal) });
    expect(limit.mock.calls).toEqual([[15_000], [15_000]]);
    limit.mockRestore();
  });

  it.each(["no answer", "a body that stops"])("gives the time-out of %s to the caller and does not keep it", async (kind) => {
    const r = await rig();
    const late = new DOMException("late", "TimeoutError");
    r.state.trade = async () => {
      if (kind === "no answer") throw late;
      return new Response(new ReadableStream({ start: (c) => c.error(late) }));
    };
    await expect(r.sign("POST", `${SERVICE}/x`)).rejects.toBe(late);
    r.state.trade = async (answer) => answer();
    expect(await r.call()).toBe("for-alice-2");
  });

  // Spec: Dev.Guide.OutsideServices part 5 — at most 300 s. 269 s: held; 270 s: 30 s before the end, traded again.
  // Wrong reading: the platform's lifetime is believed as it is, so a token given 3600 s is held for an hour.
  it("holds a longer lifetime for 300 s only", async () => {
    const r = await rig("3600");
    await r.call();
    r.state.time = NOW + 269_999;
    await r.call();
    expect(r.trades).toHaveLength(1);
    r.state.time = NOW + 270_000;
    await r.call();
    expect(r.trades).toHaveLength(2);
  });

  // Spec: Dev.Guide.OutsideServices part 5 — at most 300 s; a clock that moved back can not say how old the token is.
  // Wrong reading: a token is reused for as long as the clock reads less than its end, however far the clock moved back.
  it("trades again when the clock is before the time of the trade", async () => {
    const r = await rig();
    await r.call();
    r.state.time = NOW - 1;
    expect(await r.call()).toBe("for-alice-2");
  });

  it.each(["1e999", "0", "-5"])("uses a token of lifetime %s for its call and does not keep it", async (expiresIn) => {
    const r = await rig(expiresIn);
    expect(await r.call()).toBe("for-alice-1");
    expect(await r.call()).toBe("for-alice-2");
  });
});

describe("what the signer signs", () => {
  // Spec: Dev.Guide.OutsideServices part 4 — a person's token goes to the service's address only.
  // Wrong reading: an address that merely looks like the service's, such as the same path prefix or another port, is signed too.
  it.each([
    "https://evil.example.test/api/x",
    "http://service.example.test/api/x",
    "https://service.example.test:8443/api/x",
    "https://u:p@service.example.test/api/x",
    "https://service.example.test/apix",
    "https://service.example.test/api/../x",
    "https://service.example.test/api/%2e%2e/x",
    "https://service.example.test/API/x",
    "/api/x",
  ])("refuses %s before anything is asked or signed", async (url) => {
    const r = await rig();
    await expect(r.sign("POST", url)).rejects.toThrow("Not the depot's door.");
    expect(r.fetcher).not.toHaveBeenCalled();
    expect(r.source.signInHeaders).not.toHaveBeenCalled();
  });

  it.each([SERVICE, `${SERVICE}/`, `${SERVICE}/a/b?q=1`, "HTTPS://SERVICE.example.test:443/api/x"])("signs %s", async (url) => {
    const r = await rig();
    await expect(r.sign("GET", url)).resolves.toMatchObject({ Authorization: "DPoP for-alice-1" });
  });

  it.each(["refused", "tradeRefused"] as const)("names a missing errors.%s at set-up", (name) => {
    expect(() => serviceSigner(source, { ...settings, errors: Object.fromEntries(Object.entries(settings.errors).filter(([key]) => key !== name)) as ServiceSettings["errors"] })).toThrow(`errors.${name}`);
  });
});

describe("with the real session credential", () => {
  // Spec: Dev.Guide.OutsideServices part 11 — after another person signs in, the service sees that person.
  // Wrong reading: the token traded from the first sign-in is still used after the credential holds another person.
  it.each([false, true])("trades again for the next person (signed out in between: %s)", async (signOut) => {
    const r = await rig();
    const credential = new SessionCredential();
    const adopt = (token: string) => credential.adopt(token, { principal: token, vault: null, vaults: [] }, Date.now() + 3_600_000);
    const sign = serviceSigner(sessionProofSource(credential), { ...settings, address: SERVICE, keys: r.keys, fetcher: r.fetcher, now: () => NOW });
    await adopt("alice");
    expect((await sign("POST", `${SERVICE}/x`)).Authorization).toBe("DPoP for-alice-1");
    if (signOut) await credential.invalidate(true);
    await adopt("bob");
    expect((await sign("POST", `${SERVICE}/x`)).Authorization).toBe("DPoP for-bob-2");
  });
});
