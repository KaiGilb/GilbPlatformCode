/**
 * The full check of a JWT from the platform.
 *
 * Spec: Dev.Guide.OutsideServices parts 4, 7 and 10 — alg ES256 only; typ named; signature by the key whose kid matches; iss exactly the
 * platform's; exp in the future.
 */
import { JwtError } from "./error";
import type { KeyCache } from "./keySet";
import { parseJwt, textOf, type ParsedJwt } from "./parse";
import { signatureValid } from "./signature";

/** What a platform JWT must be. */
interface PlatformJwtRule {
  /** The required `typ` header, e.g. `at+jwt`. */
  typ: string;
  /** The platform's issuer, exactly as its tokens name it. */
  issuer: string;
  cache: KeyCache;
  /** The clock in epoch ms. */
  now?: () => number;
}

/**
 * Checks a JWT from the platform: alg ES256, the typ, a kid, the signature by that key, iss exactly the issuer, exp in the future.
 * It does not check aud, scope or anything the caller must decide.
 *
 * @param token the compact JWT
 * @param rule the typ, the issuer, the key cache and optionally the clock
 * @returns the parsed JWT, now trusted for the checks above
 * @throws JwtError (bad) naming the failed check; (keys) when the platform's keys cannot be read; Error when rule.issuer is missing or empty
 */
export async function verifyPlatformJwt(token: string, rule: PlatformJwtRule): Promise<ParsedJwt> {
  if (!rule.issuer) throw new Error("verifyPlatformJwt: issuer is missing");
  const parsed = parseJwt(token);
  if (parsed.header.alg !== "ES256") throw new JwtError("bad", "token header: alg must be ES256");
  if (parsed.header.typ !== rule.typ) throw new JwtError("bad", `token header: typ must be ${rule.typ}`);
  const key = await rule.cache.keyFor(textOf(parsed.header, "kid", "token header"));
  if (!(await signatureValid(parsed, key, "keys"))) throw new JwtError("bad", "token signature does not verify");
  if (parsed.claims.iss !== rule.issuer) throw new JwtError("bad", "token claims: iss is not the platform");
  const exp = parsed.claims.exp;
  if (typeof exp !== "number" || exp * 1000 <= (rule.now ?? Date.now)()) throw new JwtError("bad", "token claims: exp is missing or past");
  return parsed;
}
