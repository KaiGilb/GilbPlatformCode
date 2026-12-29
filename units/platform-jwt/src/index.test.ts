/**
 * The entry file of the JWT checks, with a key made in the test, a fake platform and a fixed clock.
 */
import { describe, expect, it } from "vitest";
import {
  b64urlEncode,
  JwtError,
  KeyCache,
  parseJwt,
  platformKeyReader,
  sha256B64u,
  signatureValid,
  textOf,
  verifyPlatformJwt,
  type PlatformKey,
} from "./index";

const NOW = 1_700_000_000_000;
const ISSUER = "https://id.example.test/auth";
const json = (value: unknown): string => b64urlEncode(new TextEncoder().encode(JSON.stringify(value)));

async function platform() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const key: PlatformKey = { kty: "EC", crv: "P-256", x: x!, y: y!, kid: "k1" };
  const sign = async (claims: object): Promise<string> => {
    const input = `${json({ alg: "ES256", typ: "at+jwt", kid: "k1" })}.${json(claims)}`;
    return `${input}.${b64urlEncode(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(input)))}`;
  };
  return { key, sign, cache: new KeyCache(async () => [key], () => NOW) };
}

describe("platform-jwt", () => {
  // Spec: Dev.Guide.OutsideServices part 10 — iss exactly the platform's; here the issuer is the one the caller passes in.
  // Wrong reading: a good signature by the platform key is enough, whatever issuer the token names.
  it("verifies a token against the caller's issuer and refuses another", async () => {
    const p = await platform();
    const token = await p.sign({ iss: ISSUER, exp: NOW / 1000 + 60 });
    const rule = { typ: "at+jwt", issuer: ISSUER, cache: p.cache, now: () => NOW };
    expect((await verifyPlatformJwt(token, rule)).claims.iss).toBe(ISSUER);
    await expect(verifyPlatformJwt(token, { ...rule, issuer: "https://other.example.test" })).rejects.toThrow(/iss/);
    expect(await signatureValid(parseJwt(token), p.key)).toBe(true);
  });

  it("throws an error naming a missing issuer or address", async () => {
    const p = await platform();
    await expect(verifyPlatformJwt("a.b.c", { typ: "at+jwt", issuer: "", cache: p.cache })).rejects.toThrow("issuer is missing");
    expect(() => platformKeyReader("")).toThrow("address");
  });

  it("names a missing member with a JwtError, and hashes in base64url", async () => {
    expect(() => textOf({}, "sub", "token claims")).toThrow(JwtError);
    expect(await sha256B64u("")).toBe("47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU");
  });
});
