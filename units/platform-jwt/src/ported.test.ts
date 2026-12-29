/**
 * The checks as a server sets them up: a platform JWT checked in full for one typ, and a key reader that takes the one option the
 * Cloudflare Workers runtime allows.
 */
import { describe, expect, it } from "vitest";
import { b64urlEncode, JwtError, KeyCache, platformKeyReader, verifyPlatformJwt, type PlatformKey } from "./index";

const NOW = 1_700_000_000_000;
const ISSUER = "https://id.example.test/auth";
const ADDRESS = "https://id.example.test/jwks.json";
const enc = new TextEncoder();

/** Signs a compact JWT with ES256 (test only). */
async function signJwt(key: CryptoKey, header: object, claims: object): Promise<string> {
  const input = `${b64urlEncode(enc.encode(JSON.stringify(header)))}.${b64urlEncode(enc.encode(JSON.stringify(claims)))}`;
  return `${input}.${b64urlEncode(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(input)))}`;
}

const kind = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return e instanceof JwtError ? `${e.kind}: ${e.message}` : "other";
  }
  return "no error";
};

describe("verifyPlatformJwt", () => {
  it("accepts a good one and refuses a wrong typ, a wrong iss, a past exp and no kid", async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const key: PlatformKey = { kty: "EC", crv: "P-256", x: jwk.x ?? "", y: jwk.y ?? "", kid: "k1" };
    const iat = Math.floor(NOW / 1000);
    const make = (header: object, claims: object) => signJwt(pair.privateKey, { alg: "ES256", kid: "k1", typ: "outside-service+jwt", ...header }, { iss: ISSUER, iat, exp: iat + 300, ...claims });
    const rule = { typ: "outside-service+jwt", issuer: ISSUER, cache: new KeyCache(async () => [key], () => NOW), now: () => NOW };
    expect((await verifyPlatformJwt(await make({}, { service: "x" }), rule)).claims.service).toBe("x");
    expect(await kind(verifyPlatformJwt(await make({ typ: "at+jwt" }, {}), rule))).toMatch(/typ/);
    expect(await kind(verifyPlatformJwt(await make({}, { iss: "https://evil.example.test" }), rule))).toMatch(/iss/);
    expect(await kind(verifyPlatformJwt(await make({}, { exp: iat }), rule))).toMatch(/exp/);
    expect(await kind(verifyPlatformJwt(await make({ kid: undefined }, {}), rule))).toMatch(/kid/);
  });
});

describe("the key read on a runtime that rejects redirect \"error\"", () => {
  // Spec: Dev.Guide.OutsideServices part 10 — the key set comes from the one platform address only.
  // Wrong reading: with redirect "manual" a 3xx answer is read as a key set, or followed to another address.
  it("passes exactly { redirect: \"manual\" } at the address, and refuses a 3xx answer as keys", async () => {
    const calls: unknown[][] = [];
    const ok = (async (...args: unknown[]) => (calls.push(args), new Response(JSON.stringify({ keys: [{ kty: "EC", crv: "P-256", x: "a", y: "b", kid: "k1" }] })))) as typeof fetch;
    expect(await platformKeyReader(ADDRESS, ok, { redirect: "manual" })()).toHaveLength(1);
    expect(calls).toEqual([[ADDRESS, { redirect: "manual" }]]);
    const moved = async () => new Response(null, { status: 302, headers: { location: "https://evil.example.test/jwks.json" } });
    expect(await kind(platformKeyReader(ADDRESS, moved, { redirect: "manual" })())).toMatch(/^keys: .*302/);
  });
});

describe("the key cache with reads that overlap", () => {
  const key = { kty: "EC" as const, crv: "P-256" as const, x: "a", y: "b", kid: "old" };

  // Spec: Dev.Guide.OutsideServices part 10 — what a read gave is held, also when a later read is still running.
  // Wrong reading: only the read that started last may be held, so an earlier one that ends first is thrown away.
  it("holds an earlier read's set when a later read has not ended", async () => {
    const releases: (() => void)[] = [];
    const cache = new KeyCache(() => new Promise((done) => releases.push(() => done([key]))), () => NOW);
    const first = cache.keyFor("old");
    void cache.keyFor("old");
    releases[0]?.();
    await first;
    const third = cache.keyFor("old");
    releases[2]?.();
    await third;
    expect(releases).toHaveLength(2);
  });
});
