/** Refusals the other tests do not reach. */
import { describe, expect, it } from "vitest";
import { jwkThumbprint, KeyCache, textOf, verifyPlatformJwt } from "./index";

const part = (v: unknown) => btoa(JSON.stringify(v)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe("refusals", () => {
  it("refuses another alg before any key is read", async () => {
    let reads = 0;
    const cache = new KeyCache(async () => (reads++, []));
    const token = `${part({ alg: "ES384", typ: "at+jwt", kid: "k1" })}.e30.e30`;
    await expect(verifyPlatformJwt(token, { typ: "at+jwt", issuer: "i", cache })).rejects.toThrow("alg must be ES256");
    expect(reads).toBe(0);
  });

  it("refuses an empty text member", () => {
    expect(() => textOf({ sub: "" }, "sub", "token claims")).toThrow("sub is missing or not text");
  });

  it("refuses an EC key on another curve", async () => {
    await expect(jwkThumbprint({ kty: "EC", crv: "P-384", x: "a", y: "b" })).rejects.toThrow("crv P-256");
  });
});
