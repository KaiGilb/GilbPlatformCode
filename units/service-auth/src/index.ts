/**
 * Who is asking, on an app's own server: checks a platform service token and its DPoP proof, and answers the three values that name the
 * person (azp, iss, sub). The host gives the service's address, the issuer and, per call, the key cache, the used-proof store and the clock.
 *
 * Spec: Dev.Guide.OutsideServices parts 7 to 9 — token: alg ES256, typ at+jwt, signature by the platform key of its kid, iss exact, aud
 * exactly the registered address, exp in the future, scope holds the action. Proof: typ dpop+jwt, alg ES256, public jwk, signature,
 * thumbprint equals cnf.jkt, htm, htu built from our own setting without query, iat within the window, ath required, jti never seen before.
 * htu is the setting's origin and the request's path (the unit `request-htu`): the request's own host never decides it.
 * Decision: the jti is stored only after every other check passed, so a forged proof can not use up a real jti. The caller is taken only
 * from the checked token, never from another header or a body field.
 */
import { proofHtu } from "@kaigilb/gilbplatformcode-request-htu";
import { isUniqueViolation, type Db } from "@kaigilb/gilbplatformcode-worker-db";
import { HttpError } from "@kaigilb/gilbplatformcode-worker-http";
import {
  JwtError,
  jwkThumbprint,
  parseJwt,
  type ParsedJwt,
  sha256B64u,
  signatureValid,
  textOf,
  verifyPlatformJwt,
  type KeyCache,
} from "@kaigilb/gilbplatformcode-platform-jwt";

/** The checked person: the three values of the token. */
export interface Caller {
  azp: string;
  iss: string;
  /** The person's vault address. */
  sub: string;
}

/** The store of used proofs a check writes to; {@link proofStore} makes one over D1, or a caller passes its own. */
interface UsedProofs {
  /** Forgets the proofs that expired before `nowS`, then keeps `jti` until `expiresAtS` (both epoch seconds). False when `jti` is already kept. */
  use(jti: string, expiresAtS: number, nowS: number): Promise<boolean>;
}

/** The fixed settings of a service. */
interface ServiceSettings {
  /** The registered address of this service, without a trailing slash. Empty or not a web address: every request with a token is a 503. */
  serviceAddress: string;
  /** The one issuer a token may name. */
  issuer: string;
  /** How far a proof's `iat` may be from now, in seconds (the platform allows 60). */
  proofWindowS: number;
}

/** What one check takes. */
interface CheckDeps {
  keys: KeyCache;
  proofs: UsedProofs;
  /** The clock in epoch ms. */
  now(): number;
}

interface Req {
  method: string;
  url: string;
}

type Setup = ServiceSettings & CheckDeps;

const TABLE_NAME = /^[a-z_]+$/;
const refuse = (message: string): HttpError => new HttpError(401, message);

/** Turns a JwtError into the HTTP answer: a bad token is 401, an unreadable platform key set is 503. */
function asHttp(e: unknown): never {
  if (e instanceof JwtError) {
    if (e.kind === "keys") throw new HttpError(503, "The platform's keys cannot be read now. Try again later.", { cause: e });
    throw new HttpError(401, e.message, { cause: e });
  }
  throw e;
}

function scopeHolds(scope: unknown, action: string): boolean {
  return typeof scope === "string" && scope.split(" ").includes(action);
}

/** The cnf.jkt of the token's `cnf` claim. */
function jktOf(cnf: unknown): string {
  const jkt = typeof cnf === "object" && cnf !== null ? Object.entries(cnf).find(([k]) => k === "jkt")?.[1] : undefined;
  if (typeof jkt !== "string" || jkt === "") throw refuse("token claims: cnf.jkt is missing");
  return jkt;
}

/** The token's checks (part 7) and its claims. */
async function checkToken(token: string, action: string, d: Setup): Promise<{ caller: Caller; jkt: string }> {
  const parsed = await verifyPlatformJwt(token, { typ: "at+jwt", issuer: d.issuer, cache: d.keys, now: d.now });
  const c = parsed.claims;
  if (typeof c.aud !== "string" || c.aud !== d.serviceAddress) throw refuse("token claims: aud is not this service");
  if (!scopeHolds(c.scope, action)) throw refuse(`token claims: scope does not hold ${action}`);
  const jkt = jktOf(c.cnf);
  return { caller: { azp: textOf(c, "azp", "token claims"), iss: textOf(c, "iss", "token claims"), sub: textOf(c, "sub", "token claims") }, jkt };
}

/** The proof's header checks (part 8, 1 to 3): typ, alg, a public jwk, the thumbprint against cnf.jkt, and the signature. */
async function checkProofKey(parsed: ParsedJwt, jkt: string): Promise<void> {
  const h = parsed.header;
  if (h.typ !== "dpop+jwt") throw refuse("proof header: typ must be dpop+jwt");
  if (h.alg !== "ES256") throw refuse("proof header: alg must be ES256");
  const jwk = h.jwk;
  if (typeof jwk !== "object" || jwk === null || Array.isArray(jwk)) throw refuse("proof header: jwk is missing");
  const key = Object.fromEntries(Object.entries(jwk));
  if ("d" in key) throw refuse("proof header: jwk must be a public key");
  const x = textOf(key, "x", "proof header jwk");
  const y = textOf(key, "y", "proof header jwk");
  if ((await jwkThumbprint(key)) !== jkt) throw refuse("proof key does not match the token's cnf.jkt");
  if (!(await signatureValid(parsed, { x, y }))) throw refuse("proof signature does not verify");
}

/** The proof's claim checks (part 8, 4 to 7): htm, htu, iat, ath. */
async function checkProofClaims(c: Record<string, unknown>, token: string, req: Req, d: Setup): Promise<void> {
  if (c.htm !== req.method) throw refuse("proof claims: htm does not match the request method");
  if (c.htu !== proofHtu(req.url, d.serviceAddress)) throw refuse("proof claims: htu does not match this service's address");
  const nowS = Math.floor(d.now() / 1000);
  if (typeof c.iat !== "number" || Math.abs(nowS - c.iat) > d.proofWindowS) throw refuse("proof claims: iat is outside the freshness window");
  if (typeof c.ath !== "string" || c.ath !== (await sha256B64u(token))) throw refuse("proof claims: ath does not match the token");
}

/** The proof's checks (part 8), all but the jti. Returns the jti and its iat. */
async function checkProof(proof: string, token: string, jkt: string, req: Req, d: Setup): Promise<{ jti: string; iat: number }> {
  const parsed = parseJwt(proof);
  await checkProofKey(parsed, jkt);
  await checkProofClaims(parsed.claims, token, req, d);
  return { jti: textOf(parsed.claims, "jti", "proof claims"), iat: Number(parsed.claims.iat) };
}

/** Whether the setting is an http or https address. */
function isWebAddress(address: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(address).protocol);
  } catch {
    return false;
  }
}

/** The token and proof of one request, checked in the order of the guide; the jti is used last. */
async function check(request: Request, action: string, d: Setup): Promise<Caller | null> {
  const auth = request.headers.get("authorization");
  if (auth === null) return null;
  if (!isWebAddress(d.serviceAddress)) throw new HttpError(503, "Sign-in is not set up on this server yet.");
  const [scheme, token, extra] = auth.split(" ");
  if (scheme !== "DPoP" || !token || extra !== undefined) throw refuse("Authorization must be: DPoP <token>");
  const proof = request.headers.get("dpop");
  if (!proof) throw refuse("The DPoP header is missing");
  try {
    const { caller, jkt } = await checkToken(token, action, d);
    const { jti, iat } = await checkProof(proof, token, jkt, { method: request.method, url: request.url }, d);
    // kept until its window has passed; a jti seen before is a replay
    const fresh = await d.proofs.use(jti, iat + 2 * d.proofWindowS, Math.floor(d.now() / 1000));
    if (!fresh) throw refuse("DPoP proof has already been used (replay rejected)");
    return caller;
  } catch (e) {
    return asHttp(e);
  }
}

/**
 * Makes the check of a service.
 *
 * The check is called per request with the request, the action its token's scope must hold, and the key cache, used-proof store and clock.
 * It answers the person, or null when the request carries no Authorization header at all. It throws HttpError 401 for a token or proof that
 * fails a check, and 503 when the service address is empty or not a web address (only for a request with a token, so the other routes
 * still answer) or the platform keys cannot be read.
 *
 * @param settings the service's address, the issuer and the proof window
 * @throws Error at once when the issuer is empty or the proof window is not above zero
 */
export function serviceAuth(settings: ServiceSettings): (request: Request, action: string, deps: CheckDeps) => Promise<Caller | null> {
  if (!settings.issuer) throw new Error("serviceAuth: the setting issuer is missing.");
  if (!(settings.proofWindowS > 0)) throw new Error("serviceAuth: the setting proofWindowS is missing.");
  return (request, action, deps) => check(request, action, { ...settings, ...deps });
}

/**
 * The used proofs in a D1 table with the columns `jti TEXT PRIMARY KEY` and `expires_at INTEGER` (epoch seconds). Each use is two statements:
 * the delete of the expired rows, then the insert. A D1 failure goes on to the caller.
 *
 * @param table the table's name, from the host only
 * @returns a function that makes the store for one call's database
 * @throws Error at once when the name is not lower-case letters and underscores
 */
export function proofStore(table: string): (db: Db) => UsedProofs {
  if (!TABLE_NAME.test(table)) throw new Error("proofStore: the setting table is not a table name.");
  return (db) => ({
    async use(jti, expiresAtS, nowS) {
      await db.prepare(`DELETE FROM ${table} WHERE expires_at < ?`).bind(nowS).run();
      try {
        await db.prepare(`INSERT INTO ${table} (jti, expires_at) VALUES (?, ?)`).bind(jti, expiresAtS).run();
      } catch (e) {
        if (isUniqueViolation(e)) return false;
        throw e;
      }
      return true;
    },
  });
}
