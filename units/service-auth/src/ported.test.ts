/**
 * The token and proof checks against a fake platform and real SQL. Each bad token or proof is a 401; keys the platform will not give
 * are a 503; a request with no Authorization is anonymous (null).
 */
import { describe, expect, it } from "vitest";
import { b64urlEncode, jwkThumbprint, JwtError, KeyCache, parseJwt, sha256B64u } from "@kaigilb/gilbplatformcode-platform-jwt";
import { HttpError } from "@kaigilb/gilbplatformcode-worker-http";
import { newDb, signJwt } from "../test/support";
import { proofStore, serviceAuth } from "./index";

const SERVICE = "https://service.example.test";
const ISSUER = "https://id.example.test/auth";
const NOW = Date.parse("2026-01-01T00:00:00.000Z");
const WINDOW_S = 60;
const PERSON = "https://bee.example.test/vault";

const pair = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicJwk = async (key: CryptoKey) => {
  const full = await crypto.subtle.exportKey("jwk", key);
  return { kty: "EC" as const, crv: "P-256" as const, x: full.x ?? "", y: full.y ?? "" };
};

async function newPlatform() {
  const keys = await pair();
  const pub = await publicJwk(keys.publicKey);
  return {
    privateKey: keys.privateKey,
    cache: (now: () => number) => new KeyCache(async () => [{ ...pub, kid: "k1" }], now),
    token(jkt: string, over: object = {}, header: object = {}) {
      const iat = Math.floor(NOW / 1000);
      const claims = { iss: ISSUER, sub: PERSON, aud: SERVICE, azp: "client-abc", scope: "things:write other:write", cnf: { jkt }, iat, exp: iat + 300, ...over };
      return signJwt(keys.privateKey, { alg: "ES256", kid: "k1", typ: "at+jwt", ...header }, claims);
    },
  };
}

interface Build {
  claims?: object;
  tokenHeader?: object;
  proofFor?: { method?: string; url?: string; token?: string; iat?: number };
  noProof?: boolean;
  query?: string;
  anonymous?: boolean;
}

async function setup() {
  const platform = await newPlatform();
  const person = await pair();
  const jwk = await publicJwk(person.publicKey);
  const jkt = await jwkThumbprint(jwk);
  const clock = { ms: NOW };
  const db = newDb();
  db.raw.exec("CREATE TABLE used_proofs (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)");
  const deps = { keys: platform.cache(() => clock.ms), proofs: proofStore("used_proofs")(db), now: () => clock.ms };
  const check = serviceAuth({ serviceAddress: SERVICE, issuer: ISSUER, proofWindowS: WINDOW_S });

  const proofOf = async (token: string, over: NonNullable<Build["proofFor"]> = {}) =>
    signJwt(person.privateKey, { alg: "ES256", typ: "dpop+jwt", jwk }, {
      jti: crypto.randomUUID(),
      htm: over.method ?? "POST",
      htu: over.url ?? `${SERVICE}/things`,
      iat: over.iat ?? Math.floor(clock.ms / 1000),
      ath: await sha256B64u(over.token ?? token),
    });
  const send = (token: string, proof: string | null) =>
    new Request(`${SERVICE}/things`, { method: "POST", headers: { authorization: `DPoP ${token}`, ...(proof === null ? {} : { dpop: proof }) } });
  const build = async (b: Build = {}) => {
    if (b.anonymous) return new Request(`${SERVICE}/things`, { method: "POST" });
    const token = await platform.token(jkt, b.claims, b.tokenHeader);
    const request = send(token, b.noProof ? null : await proofOf(token, b.proofFor));
    return b.query ? new Request(`${SERVICE}/things${b.query}`, request) : request;
  };
  const run = (request: Request) => check(request, "things:write", deps);
  const call = async (b: Build = {}) => run(await build(b));
  return { platform, person, jkt, clock, db, deps, check, proofOf, send, build, run, call };
}

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("expected a refusal");
}

describe("a good token and proof", () => {
  // Wrong reading: the caller is read from a header or body field; here the answer must be the token's own sub.
  it("answers the person named in the token", async () => {
    const t = await setup();
    expect(await t.call()).toEqual({ azp: "client-abc", iss: ISSUER, sub: PERSON });
  });

  // Wrong reading: htu built with the query string would refuse a request that has one.
  it("builds htu without the query string", async () => {
    const t = await setup();
    expect((await t.call({ query: "?x=1" }))?.sub).toBe(PERSON);
  });

  it("answers null when the request carries no Authorization at all", async () => {
    const t = await setup();
    expect(await t.call({ anonymous: true })).toBeNull();
  });
});

describe("a token or proof that fails a check is 401", () => {
  const cases: [string, Build][] = [
    ["a bad aud", { claims: { aud: "https://other.example.test" } }],
    ["a bad iss", { claims: { iss: "https://evil.example.test/auth" } }],
    ["a bad typ", { tokenHeader: { typ: "JWT" } }],
    ["a bad alg", { tokenHeader: { alg: "ES384" } }],
    ["an expired token", { claims: { exp: 1 } }],
    ["a scope without the action", { claims: { scope: "other:write" } }],
    ["a proof for another method", { proofFor: { method: "DELETE" } }],
    ["a proof for another address", { proofFor: { url: `${SERVICE}/others` } }],
    ["a proof for another host", { proofFor: { url: "https://evil.example.test/things" } }],
    ["a proof whose ath is for another token", { proofFor: { token: "another-token" } }],
    ["a token bound to another key", { claims: { cnf: { jkt: "not-this-key" } } }],
    ["a token with no cnf", { claims: { cnf: undefined } }],
    ["no DPoP header", { noProof: true }],
  ];
  // Wrong reading: a check that only logs and lets the request through; each case here must be refused, not answered.
  it.each(cases)("%s", async (_name, made) => {
    const t = await setup();
    expect((await refusal(t.call(made))).status).toBe(401);
  });

  // Wrong reading: checking the signature with the key the token's header carries instead of the platform's.
  it("refuses a token signed by a key the platform does not hold", async () => {
    const t = await setup();
    const token = await (await newPlatform()).token(t.jkt);
    expect((await refusal(t.run(t.send(token, await t.proofOf(token))))).status).toBe(401);
  });

  it("refuses a proof whose signature does not verify", async () => {
    const t = await setup();
    const token = await t.platform.token(t.jkt);
    const [head, body] = (await t.proofOf(token)).split(".");
    const broken = `${head}.${body}.${b64urlEncode(new Uint8Array(64).fill(1))}`;
    expect((await refusal(t.run(t.send(token, broken)))).message).toBe("proof signature does not verify");
  });

  it("refuses a proof with typ other than dpop+jwt and one with alg other than ES256", async () => {
    const t = await setup();
    const token = await t.platform.token(t.jkt);
    const good = parseJwt(await t.proofOf(token));
    for (const header of [{ ...good.header, typ: "JWT" }, { ...good.header, alg: "ES384" }]) {
      const proof = await signJwt(t.person.privateKey, header, good.claims);
      expect((await refusal(t.run(t.send(token, proof)))).status).toBe(401);
    }
  });

  // The window: iat exactly 60 s from now passes, 61 s is refused.
  it("accepts a proof 60 s old or ahead and refuses one 61 s old or ahead", async () => {
    const t = await setup();
    const token = await t.platform.token(t.jkt);
    const run = async (age: number) => t.run(t.send(token, await t.proofOf(token, { iat: NOW / 1000 - age })));
    for (const age of [WINDOW_S, -WINDOW_S]) expect((await run(age))?.sub).toBe(PERSON);
    for (const age of [WINDOW_S + 1, -WINDOW_S - 1]) expect((await refusal(run(age))).status).toBe(401);
  });
});

describe("a replayed proof", () => {
  // Wrong reading: keeping jti in one server instance's memory; the store here is the database, so a second instance also refuses it.
  it("is refused the second time", async () => {
    const t = await setup();
    const request = await t.build();
    await t.run(request.clone());
    const e = await refusal(t.run(request.clone()));
    expect([e.status, e.message]).toEqual([401, expect.stringMatching(/replay/)]);
  });

  // Wrong reading: storing the jti before the signature is checked would let a forged proof burn a real jti.
  it("is not burned by a forged proof that names it", async () => {
    const t = await setup();
    const token = await t.platform.token(t.jkt);
    const real = await t.proofOf(token);
    const [head, body] = real.split(".");
    await refusal(t.run(t.send(token, `${head}.${body}.${"A".repeat(86)}`)));
    expect((await t.run(t.send(token, real)))?.sub).toBe(PERSON);
  });

  it("is forgotten after its window, so the table does not grow without end", async () => {
    const t = await setup();
    await t.call();
    t.clock.ms += 3 * WINDOW_S * 1000;
    await t.call();
    expect(await t.db.prepare("SELECT COUNT(*) AS n FROM used_proofs").first<{ n: number }>()).toEqual({ n: 1 });
  });
});

describe("the platform keys are not readable, or Authorization is malformed", () => {
  it("answers 503 when the platform's keys cannot be read, never 401", async () => {
    const t = await setup();
    const keys = new KeyCache(async () => {
      throw new JwtError("keys", "the platform's keys could not be reached");
    });
    expect((await refusal(t.check(await t.build(), "things:write", { ...t.deps, keys }))).status).toBe(503);
  });

  it("refuses a malformed Authorization header", async () => {
    const t = await setup();
    const request = new Request(`${SERVICE}/things`, { method: "POST", headers: { authorization: "Bearer abc", dpop: "x" } });
    expect((await refusal(t.run(request))).status).toBe(401);
  });

  // A scope is a list of whole words. Wrong reading: an action that is a part of another action's name is held.
  it("does not take a part of an action name for the action", async () => {
    const t = await setup();
    expect((await refusal(t.check(await t.build(), "things:writ", t.deps))).status).toBe(401);
  });
});
