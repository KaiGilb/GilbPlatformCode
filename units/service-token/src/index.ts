/**
 * A signed-in person's way to an outside service of the identity platform: look the service up in the platform's signed answer, trade the
 * sign-in token for a token for that one service, and sign each call with it.
 *
 * Spec: Dev.Guide.OutsideServices parts 4 and 5.
 * Part 4: the address is taken only from the platform's signed answer (the host's identity origin, no redirect), checked with the shared
 * verifier: alg ES256, typ outside-service+jwt, iss, exp, kid; service.id is the id asked for. The address must equal the address the host
 * expects; if it differs, nothing is sent (fail loud). Part 5: `resource` is the service id, never the address. The service token lasts at
 * most 300 s by the device's clock: a longer lifetime is cut to that.
 * A call is bound to the sign-in token the source gives when it starts, read before anything is waited for. A held token and a running
 * lookup and trade belong to that one sign-in token. A call always carries the token of the person it started under. A call whose sign-in
 * changed while it waited is refused, except that a change which comes during the very last check is not refused.
 * Proofs: both are signed with the key the sign-in token is bound to: the trade's proof has no `ath` (`proofWithoutToken`), each call to the
 * service carries the service token and a proof with `ath` (`proofHeadersFor`).
 * Untested live: the platform's 200 shape of the lookup ("not yet verified on production") and the exchange with a proof that has no `ath`.
 */
import { textOf, verifyPlatformJwt, type KeyCache } from "@kaigilb/gilbplatformcode-platform-jwt";
import type { SessionCredential } from "@kaigilb/gilbplatformcode-signin/session";

/** A service token is renewed this many milliseconds before it ends. */
export const TOKEN_GUARD_MS = 30_000;

/** The longest a service token is held, in seconds (part 5). */
const MAX_TOKEN_S = 300;

/** How long the lookup and the trade may each take, in ms. A call that hangs would hold up every later one. */
const CALL_TIMEOUT_MS = 15_000;

/** The signed-in person's key, as far as the part may reach it. */
export interface ProofSource {
  /** `Authorization: DPoP <sign-in token>` and a proof for this request: the public `SessionCredential.authHeaders`. */
  signInHeaders(method: string, url: string): Promise<{ Authorization: string; DPoP: string }>;
  /** The proof of the trade: signed by the key the sign-in token is bound to, with no `ath` (the sign-in token travels in the body). */
  exchangeProof(method: string, url: string): Promise<string>;
  /** `Authorization: DPoP <service token>` and a proof for this request with the service token's `ath`, signed by the same key. */
  headersFor(method: string, url: string, accessToken: string): Promise<{ Authorization: string; DPoP: string }>;
}

/**
 * The proof source of the page's session credential. A signed-out credential refuses (the library's own error); nothing is sent.
 *
 * @param credential the page's session credential
 */
export function sessionProofSource(credential: Pick<SessionCredential, "authHeaders" | "proofWithoutToken" | "proofHeadersFor">): ProofSource {
  return {
    signInHeaders: (method, url) => credential.authHeaders(method, url),
    exchangeProof: (method, url) => credential.proofWithoutToken(method, url),
    headersFor: (method, url, accessToken) => credential.proofHeadersFor(method, url, accessToken),
  };
}

/** The host's error class, made for a refusal. */
interface ServiceRefusals {
  /** A refusal with this HTTP status (0 when no answer says one) and this sentence. */
  refused(status: number, message: string): Error;
  /** A refused trade: `said` is the platform's `error_description`, else its `error` code (either may be missing or not text). */
  tradeRefused(said: unknown, status: number): Error;
}

/** The host's sentences of a refusal, shown to the person: the part has no words of its own for one. */
interface ServiceSentences {
  /** The platform's signed answer names no service. */
  noService: string;
  /** The answer names a service with another id. */
  otherService: string;
  /** The service's address is not the expected one. */
  otherAddress: string;
  /** The lookup was answered with this HTTP status, not a success. */
  lookupFailed(status: number): string;
  /** A successful trade's answer lacks the token or its lifetime. */
  tradeIncomplete: string;
  /** The address to sign is not under the service's address. */
  otherUrl: string;
  /** The sign-in changed while the call waited. */
  signInChanged: string;
}

/** What the trade needs. */
export interface ServiceSettings {
  /** The identity platform's origin, with no trailing slash. */
  idOrigin: string;
  /** The issuer exactly as the platform writes it in its signed answers. */
  issuer: string;
  serviceId: string;
  /** The address the host expects: the service's address must equal it. */
  address: string;
  /** The platform's keys. */
  keys: KeyCache;
  errors: ServiceRefusals;
  sentences: ServiceSentences;
  fetcher?: typeof fetch;
  now?: () => number;
}

/** What the person's calls are signed with: headers for one request to the service. */
export type SignHeaders = (method: string, url: string) => Promise<Record<string, string>>;

/** The service named in the platform's signed answer: its id and address, each checked. */
function serviceOf(claims: Record<string, unknown>, d: ServiceSettings): string {
  const service = claims["service"];
  if (typeof service !== "object" || service === null) throw d.errors.refused(0, d.sentences.noService);
  const fields = Object.fromEntries(Object.entries(service));
  if (textOf(fields, "id", "service") !== d.serviceId) throw d.errors.refused(0, d.sentences.otherService);
  const address = textOf(fields, "address", "service");
  if (address !== d.address) throw d.errors.refused(0, d.sentences.otherAddress);
  return address;
}

/** Looks the service up and checks the signed answer. Answers the service's address, checked against the expected one. */
async function lookupAddress(d: ServiceSettings): Promise<string> {
  const res = await (d.fetcher ?? fetch)(`${d.idOrigin}/base/service/${encodeURIComponent(d.serviceId)}`, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  if (!res.ok) throw d.errors.refused(res.status, d.sentences.lookupFailed(res.status));
  const parsed = await verifyPlatformJwt(await res.text(), { typ: "outside-service+jwt", issuer: d.issuer, cache: d.keys, ...(d.now ? { now: d.now } : {}) });
  return serviceOf(parsed.claims, d);
}

/** The members of a JSON answer as a plain record (empty when the answer is not an object). */
const fieldsOf = (answer: unknown): Record<string, unknown> => (typeof answer === "object" && answer !== null ? Object.fromEntries(Object.entries(answer)) : {});

/** The address the sign-in token is traded at. */
const tradeUrl = (d: ServiceSettings): string => `${d.idOrigin}/base/oauth/token`;

/** The sign-in token the source gives now. Only the token is read from the headers: the trade's proof comes from `exchangeProof`. */
async function signInToken(source: ProofSource, d: ServiceSettings): Promise<string> {
  const held = await source.signInHeaders("POST", tradeUrl(d));
  return held.Authorization.replace(/^DPoP /, "");
}

/** A service token, with the sign-in token it was traded from. */
interface Traded {
  signIn: string;
  token: string;
  tradedAt: number;
  expiresAt: number;
}

/** The trade: the sign-in token for a token for this one service. */
async function exchange(source: ProofSource, d: ServiceSettings, signIn: string): Promise<Traded> {
  const url = tradeUrl(d);
  const proof = await source.exchangeProof("POST", url);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: signIn,
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    resource: d.serviceId,
  });
  const headers = { "content-type": "application/x-www-form-urlencoded", DPoP: proof };
  // the body holds the sign-in token, so a redirect is not followed
  const res = await (d.fetcher ?? fetch)(url, { method: "POST", headers, body: body.toString(), credentials: "omit", redirect: "error", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  // an answer that is not JSON reads as empty; a time-out or a broken connection goes on to the caller
  const answer: unknown = await res.json().catch((e: unknown) => {
    if (e instanceof SyntaxError) return null;
    throw e;
  });
  const fields = fieldsOf(answer);
  if (!res.ok) throw d.errors.tradeRefused(fields["error_description"] ?? fields["error"], res.status);
  const { access_token: token, expires_in: expires } = fields;
  if (typeof token !== "string" || typeof expires !== "number") throw d.errors.refused(res.status, d.sentences.tradeIncomplete);
  // a lifetime that is not a finite number is not believed: the token serves this call and is not kept
  const lifetimeS = Number.isFinite(expires) ? Math.min(expires, MAX_TOKEN_S) : 0;
  const tradedAt = (d.now ?? Date.now)();
  return { signIn, token, tradedAt, expiresAt: tradedAt + lifetimeS * 1000 };
}

/** The held service token and the running lookup and trade, each for one sign-in only. */
function tokenHolder(source: ProofSource, d: ServiceSettings): (signIn: string) => Traded | Promise<Traded> {
  let held: Traded | null = null;
  let running: { signIn: string; done: Promise<Traded> } | null = null;
  const lookUpAndTrade = async (signIn: string): Promise<Traded> => {
    await lookupAddress(d);
    // the person may have changed during the lookup: nothing is traded then
    if ((await signInToken(source, d)) !== signIn) throw d.errors.refused(0, d.sentences.signInChanged);
    return exchange(source, d, signIn);
  };
  // no wait here, so that calls at the same moment find the run the first of them started
  return (signIn) => {
    const now = (d.now ?? Date.now)();
    // a clock set back to before the trade says nothing about the token's age, so it is traded again. Limit: a clock set back by less keeps the
    // token that much longer than 300 s; the service still refuses it by its own clock
    if (held?.signIn === signIn && now >= held.tradedAt && now < held.expiresAt - TOKEN_GUARD_MS) return held;
    if (running?.signIn === signIn) return running.done;
    const done: Promise<Traded> = lookUpAndTrade(signIn)
      .then((traded) => {
        // an older trade that ends late must not replace what a newer one holds
        if (running?.done === done) held = traded;
        return traded;
      })
      .finally(() => {
        if (running?.done === done) running = null;
      });
    running = { signIn, done };
    return done;
  };
}

/** Whether `url` is the service's address or below it: the same origin, no user name or password, and its path or a path under it. */
function isUnder(url: string, address: string): boolean {
  try {
    const asked = new URL(url);
    const base = new URL(address);
    const path = base.pathname.replace(/\/+$/, "");
    if (asked.origin !== base.origin || asked.username || asked.password) return false;
    return asked.pathname === path || asked.pathname.startsWith(`${path}/`);
  } catch {
    return false;
  }
}

/** A missing setting is an error that names it: the part has no defaults of its own. */
function requireSettings(d: ServiceSettings): void {
  for (const name of ["idOrigin", "issuer", "serviceId", "address", "keys", "errors", "sentences"] as const) {
    if (!d[name]) throw new Error(`serviceSigner: the setting ${name} is missing.`);
  }
  for (const name of ["refused", "tradeRefused"] as const) {
    if (typeof d.errors[name] !== "function") throw new Error(`serviceSigner: the setting errors.${name} is missing.`);
  }
  for (const name of ["noService", "otherService", "otherAddress", "lookupFailed", "tradeIncomplete", "otherUrl", "signInChanged"] as const) {
    if (!d.sentences[name]) throw new Error(`serviceSigner: the setting sentences.${name} is missing.`);
  }
}

/**
 * The signer of a signed-in person's calls to the service. The service token is held until {@link TOKEN_GUARD_MS} before it ends, at most
 * 300 s by the device's clock (a clock set back by less than the token's age keeps it that much longer), and only for the sign-in it was
 * traded from. A call always carries the token of the person it started under.
 *
 * @param source the person's key
 * @param d the identity origin and issuer, the service id, the address to expect, the platform keys, the host's errors and its refusal sentences
 * @returns a function that gives the headers of one request. It rejects with the host's error for an address that is not under the service's
 * (before anything is signed or sent), when the sign-in changed while the call waited (a change during the very last check is not refused), and when the platform refuses or names another service
 * or address; with the verifier's error for a bad signature or a key set that cannot be read; with the source's error when signed out (before
 * anything is sent); and with the fetch's `TimeoutError` when the lookup or the trade takes more than 15 s (the next call tries again)
 * @throws Error naming the setting when one is missing
 */
export function serviceSigner(source: ProofSource, d: ServiceSettings): SignHeaders {
  requireSettings(d);
  const tokenFor = tokenHolder(source, d);
  return async (method, url) => {
    if (!isUnder(url, d.address)) throw d.errors.refused(0, d.sentences.otherUrl);
    // read before anything is waited for: the call is bound to the person it started under
    const signIn = await signInToken(source, d);
    const traded = await tokenFor(signIn);
    const headers = await source.headersFor(method, url, traded.token);
    // checked after signing; the check is itself a wait, and a change that comes during it is not refused
    if ((await signInToken(source, d)) !== signIn) throw d.errors.refused(0, d.sentences.signInChanged);
    return headers;
  };
}
