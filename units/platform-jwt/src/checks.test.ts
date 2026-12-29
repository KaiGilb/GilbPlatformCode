/**
 * Parsing names the wrong field, the thumbprint is RFC 7638's, and the key cache reads again once for an unknown kid and keeps a set not
 * longer than 300 s.
 */
import { describe, expect, it, vi } from "vitest";
import { b64urlDecode } from "./encoding";
import { b64urlEncode, jwkThumbprint, JwtError, KeyCache, parseJwt, platformKeyReader, signatureValid, verifyPlatformJwt } from "./index";
import { JWKS_TTL_MS, parsePlatformKeys } from "./keySet";

const NOW = 1_700_000_000_000;
const ADDRESS = "https://id.example.test/jwks.json";

const kind = (p: Promise<unknown>): Promise<string> =>
  p.then(() => "no error", (e: unknown) => (e instanceof JwtError ? `${e.kind}: ${e.message}` : "other"));

describe("parsing where the token comes in", () => {
  // Spec: Vault.WriteServer — wrong-shaped input fails with an error that names the field.
  // Wrong reading: a part that can not be read gives one general error, or a parser's own, that does not say which part is wrong.
  it("names the part that is wrong", () => {
    expect(() => parseJwt("a.b")).toThrow(/three parts/);
    expect(() => parseJwt("!!.e30.e30")).toThrow(/token header is not JSON/);
    expect(() => parseJwt(`${b64urlEncode(new TextEncoder().encode("[1]"))}.e30.e30`)).toThrow(/token header is not an object/);
    expect(() => parseJwt(`e30.${b64urlEncode(new TextEncoder().encode("nope"))}.e30`)).toThrow(/token claims is not JSON/);
  });

  it("decodes what it encodes, with no padding", () => {
    const bytes = new Uint8Array([251, 255, 254, 1]);
    expect(b64urlEncode(bytes)).toBe("-__-AQ");
    expect([...b64urlDecode("-__-AQ", "x")]).toEqual([...bytes]);
  });

  it("names the key set field that is wrong", () => {
    expect(() => parsePlatformKeys({})).toThrow(/keys is missing/);
    expect(() => parsePlatformKeys({ keys: [{ kty: "EC", crv: "P-256", x: "a" }] })).toThrow(/no x, y or kid/);
    expect(parsePlatformKeys({ keys: [{ kty: "RSA" }, { kty: "EC", crv: "P-256", x: "a", y: "b", kid: "k" }] })).toHaveLength(1);
  });
});

describe("thumbprint", () => {
  // RFC 7638 orders crv, kty, x, y. The wrong reading (the order the JWK was written in) gives another hash for the same key.
  it("is the SHA-256 of the members in RFC 7638 order", async () => {
    const jwk = { y: "yy", x: "xx", kty: "EC", crv: "P-256" };
    const expected = b64urlEncode(await crypto.subtle.digest("SHA-256", new TextEncoder().encode('{"crv":"P-256","kty":"EC","x":"xx","y":"yy"}')));
    expect(await jwkThumbprint(jwk)).toBe(expected);
  });

  it("refuses a key that is not EC P-256, naming the member", async () => {
    expect(await kind(jwkThumbprint({ kty: "RSA", crv: "P-256", x: "a", y: "b" }))).toMatch(/kty must be EC/);
    expect(await kind(jwkThumbprint({ kty: "EC", crv: "P-256", x: "a" }))).toMatch(/y is missing/);
  });
});

describe("the key cache", () => {
  const key = (kid: string) => ({ kty: "EC" as const, crv: "P-256" as const, x: "a", y: "b", kid });

  // Spec: Dev.Guide.OutsideServices part 10 — "When a token names a kid you do not have, fetch the set again, once, then decide."
  // Wrong reading: reading again on every unknown kid would let a flood of bad tokens flood the platform; here exactly one extra read.
  it("reads the set again once for an unknown kid, then refuses", async () => {
    let reads = 0;
    const cache = new KeyCache(async () => (reads++, [key("k1")]), () => NOW);
    await cache.keyFor("k1");
    expect(reads).toBe(1);
    expect(await kind(cache.keyFor("nope"))).toMatch(/bad: .*kid/);
    expect(reads).toBe(2);
  });

  // Spec: Dev.Guide.OutsideServices part 10 — "Keep the set for at most 300 seconds." At 299 s it is kept; at 300 s it is read again.
  // Wrong reading: a set exactly 300 s old is still used.
  it("keeps the set for 300 s at most", async () => {
    let reads = 0;
    let t = NOW;
    const cache = new KeyCache(async () => (reads++, [key("k1")]), () => t);
    await cache.keyFor("k1");
    t = NOW + JWKS_TTL_MS - 1;
    await cache.keyFor("k1");
    expect(reads).toBe(1);
    t = NOW + JWKS_TTL_MS;
    await cache.keyFor("k1");
    expect(reads).toBe(2);
  });

  // Spec: Dev.Guide.OutsideServices part 10 — an unknown kid: fetch the set again, once.
  // Wrong reading: a set that was just read for this same call is read a second time.
  it("reads once for an unknown kid when nothing was held", async () => {
    let reads = 0;
    const cache = new KeyCache(async () => (reads++, [key("k1")]), () => NOW);
    expect(await kind(cache.keyFor("nope"))).toMatch(/bad: .*kid/);
    expect(reads).toBe(1);
  });

  it("reads the platform's one address, with no redirect and no credential, and says keys when it cannot", async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    const ok = platformKeyReader(ADDRESS, async (url, init) => (seen.push({ url: String(url), init }), new Response(JSON.stringify({ keys: [key("k1")] }))));
    expect(await ok()).toHaveLength(1);
    expect(seen[0]?.url).toBe(ADDRESS);
    expect(seen[0]?.init).toMatchObject({ redirect: "error", credentials: "omit" });
    expect(await kind(platformKeyReader(ADDRESS, async () => new Response("no", { status: 500 }))())).toMatch(/^keys: .*500/);
    expect(await kind(platformKeyReader(ADDRESS, async () => { throw new Error("offline"); })())).toMatch(/^keys: .*reached/);
  });
});

describe("the key read's options", () => {
  const answer = () => new Response(JSON.stringify({ keys: [] }));

  // Spec: Dev.Guide.OutsideServices part 10 — a read that hangs ends by itself, each read with its own 15 s.
  // Wrong reading: one signal is made when the reader is set up and shared, so every read after the first 15 s is aborted at once.
  it("gives each read its own 15 s signal when the caller gives no options", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout");
    const signals: unknown[] = [];
    const read = platformKeyReader(ADDRESS, async (_url, init) => (signals.push(init?.signal), answer()));
    await read();
    await read();
    expect(limit.mock.calls).toEqual([[15_000], [15_000]]);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).not.toBe(signals[0]);
    limit.mockRestore();
  });

  it.each(["before the answer", "while the body is read"])("says keys for an abort %s", async (when) => {
    const stop = new AbortController();
    const limit = vi.spyOn(AbortSignal, "timeout").mockReturnValue(stop.signal);
    const read = platformKeyReader(ADDRESS, async (_url, init) => {
      const aborted = new Promise<never>((_, fail) => init?.signal?.addEventListener("abort", () => fail(init.signal?.reason)));
      if (when === "before the answer") return aborted;
      return new Response(new ReadableStream({ start: (c) => void aborted.catch((e: unknown) => c.error(e)) }));
    });
    const got = kind(read());
    stop.abort(new DOMException("late", "TimeoutError"));
    expect(await got).toMatch(/^keys: /);
    limit.mockRestore();
  });

  it("passes the caller's options on as they are", async () => {
    const own: RequestInit = { redirect: "manual" };
    const seen: unknown[] = [];
    await platformKeyReader(ADDRESS, async (_url, init) => (seen.push(init), answer()), own)();
    expect(seen[0]).toBe(own);
    expect(own).toEqual({ redirect: "manual" });
  });
});

const part = (v: unknown) => b64urlEncode(new TextEncoder().encode(JSON.stringify(v)));

describe("what can not be read or used is a JwtError", () => {
  // Spec: Dev.Guide.OutsideServices part 7 — a bad token is refused; a text atob can not decode (length 1 over a multiple of 4) is one.
  // Wrong reading: atob's own error is let through, so a bad signature looks like a server failure.
  it.each(["A", "AAAAA"])("says bad, naming the part, for the undecodable signature %s", (signature) => {
    expect(() => parseJwt(`e30.e30.${signature}`)).toThrow(JwtError);
    expect(() => parseJwt(`e30.e30.${signature}`)).toThrow(/token signature is not base64url/);
  });

  // RFC 7515 4.1.11: a critical extension that is not understood makes the JWT invalid. None is understood.
  it.each([["x-new"], [], null])("refuses a header with crit %j", (crit) => {
    expect(() => parseJwt(`${part({ crit })}.e30.e30`)).toThrow(/crit/);
  });

  // Spec: Dev.Guide.OutsideServices part 10 — a platform key that can not be used is the key set's fault, not the sender's.
  // Wrong reading: any key that fails to import is called a bad token, also when it is the platform's own.
  it("says keys for a platform key that can not be imported, and bad for a sender's", async () => {
    const broken = { kty: "EC" as const, crv: "P-256" as const, x: "AAAA", y: "AAAA", kid: "k1" };
    const token = `${part({ alg: "ES256", typ: "at+jwt", kid: "k1" })}.e30.e30`;
    const cache = new KeyCache(async () => [broken], () => NOW);
    expect(await kind(verifyPlatformJwt(token, { typ: "at+jwt", issuer: "i", cache }))).toMatch(/^keys: /);
    expect(await kind(signatureValid(parseJwt(token), broken))).toMatch(/^bad: /);
  });
});

describe("the key cache under a moved clock and calls at the same moment", () => {
  const key = { kty: "EC" as const, crv: "P-256" as const, x: "a", y: "b", kid: "k1" };

  // Spec: Dev.Guide.OutsideServices part 10 — at most 300 s; a clock that moved back can not say how old the set is.
  // Wrong reading: a set whose age comes out below zero counts as fresh.
  it("reads again when the clock is before the time of the read", async () => {
    let reads = 0;
    let t = NOW;
    const cache = new KeyCache(async () => (reads++, [key]), () => t);
    await cache.keyFor("k1");
    t = NOW - 1;
    await cache.keyFor("k1");
    expect(reads).toBe(2);
  });

  // Spec: Dev.Guide.OutsideServices part 10 — the cache lives in a Worker isolate, where one request can not wait on another's I/O.
  // Wrong reading: the second call joins the first call's running read, to save one.
  it("lets each of two calls at the same moment finish by its own read", async () => {
    const releases: (() => void)[] = [];
    const cache = new KeyCache(() => new Promise((done) => releases.push(() => done([key]))), () => NOW);
    const first = cache.keyFor("k1");
    const second = cache.keyFor("k1");
    expect(releases).toHaveLength(2);
    releases[1]?.();
    expect(await second).toEqual(key);
    releases[0]?.();
    expect(await first).toEqual(key);
  });

  it("answers the second call when the first call's read never ends", async () => {
    let reads = 0;
    const cache = new KeyCache(() => (++reads === 1 ? new Promise(() => {}) : Promise.resolve([key])), () => NOW);
    void cache.keyFor("k1");
    expect(await cache.keyFor("k1")).toEqual(key);
    expect(reads).toBe(2);
  });

  // Spec: Dev.Guide.OutsideServices part 10 — the set is fetched again for an unknown kid; what a later read gave stays.
  // Wrong reading: the answer that arrives last is the newest, so an earlier read that ends late replaces a later one's set.
  it("does not let a read that started earlier replace the set of a later one", async () => {
    const releases: ((kid: string) => void)[] = [];
    const cache = new KeyCache(() => new Promise((done) => releases.push((kid) => done([{ ...key, kid }]))), () => NOW);
    const first = cache.keyFor("old");
    const second = cache.keyFor("new");
    releases[1]?.("new");
    await second;
    releases[0]?.("old");
    expect((await first).kid).toBe("old");
    const third = cache.keyFor("new");
    // a third read would be a sign that the later set was lost: it is answered, so the test fails instead of hanging
    releases[2]?.("new");
    await third;
    expect(releases).toHaveLength(2);
  });

  it("does not keep a failed read", async () => {
    let reads = 0;
    const cache = new KeyCache(async () => {
      if (++reads <= 2) throw new JwtError("keys", "down");
      return [key];
    }, () => NOW);
    const both = await Promise.all([kind(cache.keyFor("k1")), kind(cache.keyFor("k1"))]);
    expect(both).toEqual(["keys: down", "keys: down"]);
    expect(await cache.keyFor("k1")).toEqual(key);
    expect(reads).toBe(3);
  });
});
