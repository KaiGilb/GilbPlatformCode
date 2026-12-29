/**
 * What is done with an EC P-256 key: its thumbprint, and the check of an ES256 signature.
 */
import { enc, sha256B64u } from "./encoding";
import { JwtError } from "./error";
import { textOf, type ParsedJwt } from "./parse";

/**
 * The RFC 7638 thumbprint of an EC P-256 public key: SHA-256 of the members in order, base64url.
 *
 * @param jwk a JWK with kty EC, crv P-256, x and y
 * @throws JwtError (bad) naming the member when the key is not such a JWK
 */
export async function jwkThumbprint(jwk: Record<string, unknown>): Promise<string> {
  const kty = textOf(jwk, "kty", "jwk");
  const crv = textOf(jwk, "crv", "jwk");
  const x = textOf(jwk, "x", "jwk");
  const y = textOf(jwk, "y", "jwk");
  if (kty !== "EC" || crv !== "P-256") throw new JwtError("bad", "jwk: kty must be EC and crv P-256");
  return sha256B64u(`{"crv":"${crv}","kty":"${kty}","x":"${x}","y":"${y}"}`);
}

/**
 * Checks an ES256 signature over a parsed JWT with a public key.
 *
 * @param parsed the parsed JWT
 * @param jwk the public key (kty EC, crv P-256, x, y)
 * @param unusable whose fault a key the runtime cannot import is: `bad` for the sender's own key, `keys` for one of the platform's set
 * @returns true when the signature is valid
 * @throws JwtError of the kind `unusable` when the runtime cannot import the key
 */
export async function signatureValid(parsed: ParsedJwt, jwk: { x: string; y: string }, unusable: "bad" | "keys" = "bad"): Promise<boolean> {
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch (e) {
    throw new JwtError(unusable, "the public key cannot be used", { cause: e });
  }
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, parsed.signature, enc.encode(parsed.signingInput));
}
