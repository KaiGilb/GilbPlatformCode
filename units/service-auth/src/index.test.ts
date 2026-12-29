/** The service check through the entry file: a fake platform at example.test, a fixed clock, an in-memory proof store. */
import { describe, expect, it } from "vitest";
import { jwkThumbprint, KeyCache, sha256B64u } from "@kaigilb/gilbplatformcode-platform-jwt";
import { HttpError } from "@kaigilb/gilbplatformcode-worker-http";
import { newDb } from "../test/support";
import { signJwt } from "../test/support";
import { proofStore, serviceAuth } from "./index";

const SERVICE = "https://service.example.test";
const ISSUER = "https://id.example.test/auth";
const NOW = Date.parse("2026-01-01T00:00:00.000Z");

const pair = () => crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);

async function world() {
  const platform = await pair();
  const person = await pair();
  const pub = await crypto.subtle.exportKey("jwk", platform.publicKey);
  const keys = new KeyCache(async () => [{ kty: "EC", crv: "P-256", x: pub.x ?? "", y: pub.y ?? "", kid: "k1" }], () => NOW);
  const full = await crypto.subtle.exportKey("jwk", person.publicKey);
  const jwk = { kty: "EC", crv: "P-256", x: full.x ?? "", y: full.y ?? "" };
  const iat = NOW / 1000;
  const claims = { iss: ISSUER, sub: "https://p.example.test/vault", aud: SERVICE, azp: "client-1", scope: "things:write", cnf: { jkt: await jwkThumbprint(jwk) }, iat, exp: iat + 300 };
  const token = await signJwt(platform.privateKey, { alg: "ES256", kid: "k1", typ: "at+jwt" }, claims);
  const proof = await signJwt(person.privateKey, { alg: "ES256", typ: "dpop+jwt", jwk }, { jti: "one", htm: "POST", htu: `${SERVICE}/things`, iat, ath: await sha256B64u(token) });
  // another host in the request: htu is built from the setting only
  const request = () => new Request("https://other.example.test/things?q=1", { method: "POST", headers: { authorization: `DPoP ${token}`, dpop: proof } });
  /** A request whose token or proof differs: `over` replaces members of the claims or headers. */
  const other = async (over: { claims?: object; header?: object; proofHeader?: object; proofClaims?: object; signature?: string; url?: string } = {}) => {
    const t = await signJwt(platform.privateKey, { alg: "ES256", kid: "k1", typ: "at+jwt", ...over.header }, { ...claims, ...over.claims });
    const p = await signJwt(person.privateKey, { alg: "ES256", typ: "dpop+jwt", jwk, ...over.proofHeader }, { jti: "two", htm: "POST", htu: `${SERVICE}/things`, iat, ath: await sha256B64u(t), ...over.proofClaims });
    return new Request(over.url ?? `${SERVICE}/things`, { method: "POST", headers: { authorization: `DPoP ${t}`, dpop: p } });
  };
  const privateD = (await crypto.subtle.exportKey("jwk", person.privateKey)).d;
  const used: [string, number, number][] = [];
  const proofs = { use: async (jti: string, until: number, now: number) => !used.some((u) => u[0] === jti) && used.push([jti, until, now]) > 0 };
  return { keys, proofs, used, request, other, jwk, privateD, deps: { keys, proofs, now: () => NOW } };
}

const settings = { serviceAddress: SERVICE, issuer: ISSUER, proofWindowS: 60 };
const status = (p: Promise<unknown>) => p.then(() => 0, (e: unknown) => (e instanceof HttpError ? e.status : -1));

describe("serviceAuth", () => {
  // Spec: Dev.Guide.OutsideServices parts 7 to 9 — the person is the token's own azp, iss and sub; a proof is used once.
  // Wrong reading: a proof that passed once may be sent again while its iat is still in the window.
  it("answers the person once, keeps the jti until its window has passed, and refuses the replay", async () => {
    const w = await world();
    const check = serviceAuth(settings);
    expect(await check(w.request(), "things:write", w.deps)).toEqual({ azp: "client-1", iss: ISSUER, sub: "https://p.example.test/vault" });
    expect(w.used).toEqual([["one", NOW / 1000 + 120, NOW / 1000]]);
    expect(await status(check(w.request(), "things:write", w.deps))).toBe(401);
  });

  // Spec: Dev.Guide.OutsideServices part 9 — the jti is kept only after every other check passed.
  // Wrong reading: the jti is stored as soon as the proof is read, before the token's scope is checked.
  it("keeps nothing for a request that fails a check", async () => {
    const w = await world();
    expect(await status(serviceAuth(settings)(w.request(), "things:delete", w.deps))).toBe(401);
    expect(w.used).toEqual([]);
  });

  it("answers null with no Authorization even when the address is empty, and 503 with a token", async () => {
    const w = await world();
    const check = serviceAuth({ ...settings, serviceAddress: "" });
    expect(await check(new Request(`${SERVICE}/things`), "things:write", w.deps)).toBeNull();
    expect(await status(check(w.request(), "things:write", w.deps))).toBe(503);
  });

  it("throws at set-up, naming the setting that is missing", () => {
    expect(() => serviceAuth({ ...settings, issuer: "" })).toThrow(/issuer/);
    expect(() => serviceAuth({ ...settings, proofWindowS: 0 })).toThrow(/proofWindowS/);
  });
});

describe("proofStore", () => {
  it("says false for a kept jti, and forgets it once it has expired", async () => {
    const db = newDb();
    db.raw.exec("CREATE TABLE used_proofs (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)");
    const store = proofStore("used_proofs")(db);
    expect(await store.use("a", 200, 100)).toBe(true);
    expect(await store.use("a", 200, 200)).toBe(false);
    expect(await store.use("a", 300, 201)).toBe(true);
    expect(db.raw.prepare("SELECT jti, expires_at FROM used_proofs").all()).toEqual([{ jti: "a", expires_at: 300 }]);
  });

  it("refuses a table name that is not one", () => {
    expect(() => proofStore("x; DROP TABLE y")).toThrow(/table/);
  });
});

describe("what a forged or odd request gets", () => {
  const answer = async (request: Request, deps: Parameters<ReturnType<typeof serviceAuth>>[2], over: object = {}) =>
    serviceAuth({ ...settings, ...over })(request, "things:write", deps).then(() => "200", (e: unknown) => (e instanceof HttpError ? `${e.status} ${e.message}` : "500"));
  const withProof = (request: Request, change: (proof: string) => string) => {
    const headers = new Headers(request.headers);
    headers.set("dpop", change(headers.get("dpop") ?? ""));
    return new Request(request, { headers });
  };

  // Spec: Dev.Guide.OutsideServices part 7 — a signature that can not be decoded is a refusal, not a server failure.
  // Wrong reading: a signature that is not base64url throws past the refusal and answers 500.
  it("is 401 for an undecodable token or proof signature", async () => {
    const w = await world();
    const request = await w.other();
    const headers = new Headers(request.headers);
    headers.set("authorization", `${(headers.get("authorization") ?? "").split(".").slice(0, 2).join(".")}.A`);
    expect(await answer(new Request(request, { headers }), w.deps)).toMatch(/^401/);
    expect(await answer(withProof(await w.other(), (p) => `${p.slice(0, p.lastIndexOf("."))}.AAAAA`), w.deps)).toMatch(/^401/);
  });

  // Spec: Dev.Guide.OutsideServices part 8.1 — typ, alg and a PUBLIC jwk, although the signature is good.
  // Wrong reading: a proof whose signature verifies is accepted whatever its header says.
  it.each([
    ["another typ", { typ: "JWT" }, /^401 .*typ must be dpop\+jwt/],
    ["another alg", { alg: "none" }, /^401 .*alg must be ES256/],
    ["a critical header", { crit: ["y"], y: 1 }, /^401 .*crit/],
  ])("refuses a proof with %s", async (_name, proofHeader, said) => {
    const w = await world();
    expect(await answer(await w.other({ proofHeader }), w.deps)).toMatch(said);
  });

  // Spec: Dev.Guide.OutsideServices part 8.1; RFC 9449 4.3 — the proof's jwk holds no private member.
  // Wrong reading: a jwk that also holds the private member is fine, because its x and y still verify the signature.
  it("refuses a proof whose jwk holds the private key", async () => {
    const w = await world();
    expect(await answer(await w.other({ proofHeader: { jwk: { ...w.jwk, d: w.privateD } } }), w.deps)).toMatch(/^401 .*public key/);
  });

  // Spec: Dev.Guide.OutsideServices part 8 — Authorization is "DPoP <token>", nothing after it.
  // Wrong reading: the first two words are read and the rest is ignored.
  it("is 401 for a third word in Authorization", async () => {
    const w = await world();
    const request = w.request();
    const headers = new Headers(request.headers);
    headers.set("authorization", `${headers.get("authorization")} extra`);
    expect(await answer(new Request(request, { headers }), w.deps)).toMatch(/^401 Authorization/);
  });

  // RFC 7515 4.1.11
  it("refuses a token with a critical header", async () => {
    const w = await world();
    expect(await answer(await w.other({ header: { crit: ["x"], x: true } }), w.deps)).toMatch(/^401 .*crit/);
  });

  // Spec: Dev.Guide.OutsideServices parts 2 and 8.5 — a registered address may hold a path; htu is its origin and the request's path.
  // Wrong reading: htu is built from the request's own host, or the registered path is added to the request's path a second time.
  it("accepts a call to a service registered at an address with a path, whatever host the request names", async () => {
    const w = await world();
    const address = `${SERVICE}/api`;
    const made = { claims: { aud: address }, proofClaims: { htu: `${address}/things` }, url: "https://other.example.test/api/things?q=1" };
    expect(await answer(await w.other(made), w.deps, { serviceAddress: address })).toBe("200");
    const elsewhere = { ...made, proofClaims: { htu: "https://other.example.test/api/things" } };
    expect(await answer(await w.other(elsewhere), w.deps, { serviceAddress: address })).toMatch(/^401 .*htu/);
  });

  // A setting that is not an address refuses the signed calls only, as an empty one does.
  it.each(["not an address", "service.example.test", "service.example.test:8443"])("is 503 for the address %s, and null with no token", async (serviceAddress) => {
    const w = await world();
    expect(await answer(w.request(), w.deps, { serviceAddress })).toMatch(/^503/);
    expect(await serviceAuth({ ...settings, serviceAddress })(new Request(`${SERVICE}/things`), "things:write", w.deps)).toBeNull();
  });

  // Spec: Dev.Guide.OutsideServices part 10 — an unusable platform key is "keys cannot be read".
  // Wrong reading: a platform key that can not be imported makes the caller's token bad, answered 401.
  it("is 503 for a platform key that can not be imported", async () => {
    const w = await world();
    const keys = new KeyCache(async () => [{ kty: "EC", crv: "P-256", x: "AAAA", y: "AAAA", kid: "k1" }], () => NOW);
    expect(await answer(w.request(), { ...w.deps, keys })).toMatch(/^503/);
  });

  // Only the unique key says "seen before": another constraint is the database's failure and goes on to the caller.
  it("does not call another constraint failure a replay", async () => {
    const w = await world();
    const db = newDb();
    db.raw.exec("CREATE TABLE used_proofs (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, extra TEXT NOT NULL)");
    await expect(proofStore("used_proofs")(db).use("a", 200, 100)).rejects.toThrow("NOT NULL constraint failed");
    expect(await answer(w.request(), { ...w.deps, proofs: proofStore("used_proofs")(db) })).toBe("500");
  });
});
