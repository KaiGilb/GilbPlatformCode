/**
 * The signed-in trade through the entry file, against a fake platform: look the service up, trade the sign-in token, sign the call.
 * Fakes: the platform's service lookup and token trade are GUESSES of the live shapes; the key used to sign is generated in the test.
 */
import { describe, expect, it } from "vitest";
import { b64urlEncode, KeyCache, type PlatformKey } from "@kaigilb/gilbplatformcode-platform-jwt";
import { serviceSigner, sessionProofSource, type ProofSource, type ServiceSettings } from "./index";

const enc = new TextEncoder();
const ID = "https://id.example.test";
const ISSUER = `${ID}/auth`;
const SERVICE = "https://service.example.test";
const SERVICE_ID = "svc-1";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** The host's error class. */
class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const sentences: ServiceSettings["sentences"] = {
  noService: "The sign-in service's answer names no service. Nothing was sent.",
  otherService: "The sign-in service named another service. Nothing was sent.",
  otherAddress: "The service's address is not the one this app expects. Nothing was sent.",
  lookupFailed: (status) => `The sign-in service could not name the service (HTTP ${status}). Nothing was sent.`,
  tradeIncomplete: "The sign-in trade's answer has no access_token or expires_in. Nothing was sent.",
  otherUrl: "The address of this call is not the service's. Nothing was sent.",
  signInChanged: "The sign-in changed while this call was waiting. Nothing was sent. Try again.",
};

/** A host's wiring of the signer: the fake platform's addresses, an error class and the sentences. */
function signerFor(source: ProofSource, settings: Pick<ServiceSettings, "serviceId" | "address" | "keys" | "fetcher" | "now">) {
  return serviceSigner(source, {
    ...settings,
    idOrigin: ID,
    issuer: ISSUER,
    sentences,
    errors: {
      refused: (status, message) => new Refused(status, message),
      tradeRefused: (said, status) => new Refused(status, typeof said === "string" && said ? said : `refused (HTTP ${status})`),
    },
  });
}

/** The fake platform: a key that signs the service lookup, and the lookup and trade endpoints. */
async function fakePlatform(over: { address?: string; id?: string; typ?: string } = {}) {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const key: PlatformKey = { kty: "EC", crv: "P-256", x: jwk.x ?? "", y: jwk.y ?? "", kid: "k1" };
  let clock = Date.parse("2026-12-13T10:00:00.000Z");
  const iat = () => Math.floor(clock / 1000);
  const sign = async (header: object, claims: object) => {
    const input = `${b64urlEncode(enc.encode(JSON.stringify(header)))}.${b64urlEncode(enc.encode(JSON.stringify(claims)))}`;
    return `${input}.${b64urlEncode(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, enc.encode(input)))}`;
  };
  const sent: { url: string; init: RequestInit }[] = [];
  let trades = 0;
  const fetcher: typeof fetch = async (url, init = {}) => {
    sent.push({ url: String(url), init });
    if (url === `${ID}/base/service/${SERVICE_ID}`) {
      const claims = { service: { id: over.id ?? SERVICE_ID, address: over.address ?? SERVICE, actions: ["things:write"] }, iss: ISSUER, iat: iat(), exp: iat() + 300 };
      return new Response(await sign({ alg: "ES256", kid: "k1", typ: over.typ ?? "outside-service+jwt" }, claims), { status: 200, headers: { "content-type": "application/jwt" } });
    }
    if (url === `${ID}/base/oauth/token`) {
      trades++;
      return json(200, { access_token: `svc-token-${trades}`, token_type: "DPoP", expires_in: 300 });
    }
    return json(404, {});
  };
  return { keys: new KeyCache(async () => [key], () => clock), fetcher, sent, advance: (ms: number) => (clock += ms), now: () => clock, trades: () => trades };
}

const source = (): ProofSource & { proofs: string[] } => {
  const proofs: string[] = [];
  return {
    proofs,
    signInHeaders: async (m, u) => ({ Authorization: "DPoP signin-token", DPoP: `proof-signin ${m} ${u}` }),
    exchangeProof: async (m, u) => `proof-exchange ${m} ${u}`,
    headersFor: async (m, u, t) => (proofs.push(`${m} ${u} ${t}`), { Authorization: `DPoP ${t}`, DPoP: `proof-for ${m} ${u}` }),
  };
};

describe("the signed-in trade", () => {
  const signer = async (over: Parameters<typeof fakePlatform>[0] = {}) => {
    const p = await fakePlatform(over);
    const src = source();
    return { p, src, sign: signerFor(src, { serviceId: SERVICE_ID, address: SERVICE, keys: p.keys, fetcher: p.fetcher, now: p.now }) };
  };

  // Spec: Dev.Guide.OutsideServices parts 4 and 5 — look the service up (no redirect, no credential), trade the sign-in token with `resource` = the service id, sign the call.
  // Wrong reading: `resource` is the address, the sign-in token goes to the service, or the lookup follows a redirect.
  it("looks the service up, trades the sign-in token for it, and signs the call with the service token", async () => {
    const t = await signer();
    const headers = await t.sign("POST", `${SERVICE}/things`);
    expect(headers).toEqual({ Authorization: "DPoP svc-token-1", DPoP: `proof-for POST ${SERVICE}/things` });
    expect(t.src.proofs).toEqual([`POST ${SERVICE}/things svc-token-1`]);
    const [lookup, trade] = t.p.sent;
    expect(lookup!.url).toBe(`${ID}/base/service/${SERVICE_ID}`);
    expect(lookup!.init).toMatchObject({ redirect: "error", credentials: "omit" });
    const form = new URLSearchParams(String(trade!.init.body));
    expect(Object.fromEntries(form)).toEqual({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: "signin-token",
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      resource: SERVICE_ID,
    });
    expect(JSON.stringify(trade!.init.headers)).not.toContain("Authorization"); // the trade carries the sign-in token in its body and a proof, no Authorization
    expect(JSON.stringify(t.p.sent.map((s) => s.url))).not.toContain(SERVICE); // the sign-in token never goes near the service
  });

  // Spec: Dev.Guide.OutsideServices part 4 — the address must equal the address the host expects; if it differs, fail loud and send nothing.
  // Wrong reading: the app trusts the address in the answer and sends the token there.
  it("fails loud and sends nothing when the platform names another address, another id, or a lookup with the wrong typ", async () => {
    for (const [over, words] of [
      [{ address: "https://evil.example.test" }, "address is not the one this app expects"],
      [{ id: "svc-other" }, "named another service"],
      [{ typ: "at+jwt" }, "typ"],
    ] as const) {
      const t = await signer(over);
      await expect(t.sign("POST", `${SERVICE}/things`)).rejects.toThrow(words);
      expect(t.p.trades()).toBe(0);
      expect(t.src.proofs).toEqual([]);
    }
  });

  it("shows the platform's sentence when the trade is refused, and when the lookup is not found", async () => {
    const p = await fakePlatform();
    const refusing: typeof fetch = async (url, init) => (String(url).endsWith("/oauth/token") ? json(400, { error: "invalid_grant", error_description: "this person has no WebID yet: create a vault first" }) : p.fetcher(url, init));
    const sign = signerFor(source(), { serviceId: SERVICE_ID, address: SERVICE, keys: p.keys, fetcher: refusing, now: p.now });
    await expect(sign("POST", `${SERVICE}/things`)).rejects.toMatchObject({ status: 400, message: "this person has no WebID yet: create a vault first" });
    const gone: typeof fetch = async () => json(404, { error: "not found" });
    const lost = signerFor(source(), { serviceId: SERVICE_ID, address: SERVICE, keys: p.keys, fetcher: gone, now: p.now });
    await expect(lost("POST", `${SERVICE}/things`)).rejects.toMatchObject({ status: 404 });
  });

  it("names the field when the trade's answer is the wrong shape", async () => {
    const p = await fakePlatform();
    const odd: typeof fetch = async (url, init) => (String(url).endsWith("/oauth/token") ? json(200, { access_token: "t" }) : p.fetcher(url, init));
    const sign = signerFor(source(), { serviceId: SERVICE_ID, address: SERVICE, keys: p.keys, fetcher: odd, now: p.now });
    await expect(sign("POST", `${SERVICE}/things`)).rejects.toThrow("no access_token or expires_in");
  });

  // Spec: Dev.Guide.OutsideServices part 5 — the trade's proof has no ath and is not the sign-in call's proof; the service call's proof comes from the other door.
  // Wrong reading: the trade reuses the proof made for the sign-in token (it carries that token's ath), or the service call is signed like a sign-in call.
  it("sends the trade a proof from exchangeProof, not the sign-in call's proof", async () => {
    const t = await signer();
    await t.sign("POST", `${SERVICE}/things`);
    const trade = t.p.sent[1]!;
    expect(trade.init.headers).toMatchObject({ DPoP: `proof-exchange POST ${ID}/base/oauth/token` });
    expect(JSON.stringify(trade.init.headers)).not.toContain("proof-signin");
  });

  // Spec: Dev.Guide.OutsideServices part 5 — each door of the real source goes to the library's matching method, with the same arguments.
  it("sessionProofSource calls the credential's three methods with the request it was given", async () => {
    const calls: string[] = [];
    const real = sessionProofSource({
      authHeaders: async (m, u) => (calls.push(`auth ${m} ${u}`), { Authorization: "DPoP t", DPoP: "p" }),
      proofWithoutToken: async (m, u) => (calls.push(`without ${m} ${u}`), "proof-x"),
      proofHeadersFor: async (m, u, tok) => (calls.push(`for ${m} ${u} ${tok}`), { Authorization: `DPoP ${tok}`, DPoP: "proof-y" }),
    });
    expect(await real.signInHeaders("POST", "https://a.example.test/")).toEqual({ Authorization: "DPoP t", DPoP: "p" });
    expect(await real.exchangeProof("POST", "https://b.example.test/")).toBe("proof-x");
    expect(await real.headersFor("PATCH", "https://c.example.test/", "tok")).toEqual({ Authorization: "DPoP tok", DPoP: "proof-y" });
    expect(calls).toEqual(["auth POST https://a.example.test/", "without POST https://b.example.test/", "for PATCH https://c.example.test/ tok"]);
  });

  it("a signed-out credential refuses with the library's own error and sends nothing", async () => {
    const out = new Error("signed out");
    const refuse = async (): Promise<never> => Promise.reject(out);
    const p = await fakePlatform();
    const sign = signerFor(sessionProofSource({ authHeaders: refuse, proofWithoutToken: refuse, proofHeadersFor: refuse }), { serviceId: SERVICE_ID, address: SERVICE, keys: p.keys, fetcher: p.fetcher, now: p.now });
    await expect(sign("POST", `${SERVICE}/things`)).rejects.toBe(out);
    expect(p.sent.map((s) => s.url).filter((u) => u.includes("/oauth/token"))).toEqual([]);
  });
});

describe("the token a trade sends", () => {
  // Spec: Dev.Guide.OutsideServices part 11 — a call never goes out as another person than the one it started under.
  // Wrong reading: the sign-in token is read again when the trade's body is built, after its proof was signed.
  it("is the one the call started under, also when the sign-in changes while the trade's proof is signed", async () => {
    const p = await fakePlatform();
    let signIn = "alice";
    const src: ProofSource = {
      ...source(),
      signInHeaders: async () => ({ Authorization: `DPoP ${signIn}`, DPoP: "p" }),
      exchangeProof: async () => {
        signIn = "bob";
        return "proof";
      },
    };
    const sign = signerFor(src, { serviceId: SERVICE_ID, address: SERVICE, keys: p.keys, fetcher: p.fetcher, now: p.now });
    await expect(sign("POST", `${SERVICE}/things`)).rejects.toThrow("The sign-in changed");
    expect(new URLSearchParams(String(p.sent[1]?.init.body)).get("subject_token")).toBe("alice");
  });
});
