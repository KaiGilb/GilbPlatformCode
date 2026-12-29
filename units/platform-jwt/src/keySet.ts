/**
 * The platform's key set: read from the one address the caller gives, parsed, and held for a short time.
 *
 * Spec: Dev.Guide.OutsideServices part 10 — the key set kept at most 300 s, fetched again once for an unknown kid, from the one platform
 * address only.
 */
import { JwtError } from "./error";
import { isRecord } from "./parse";

/** How long a key set is kept, in ms. */
export const JWKS_TTL_MS = 300_000;

/** How long one read may take with the default options, in ms. */
const READ_TIMEOUT_MS = 15_000;

/** A public P-256 key as the platform lists it. */
export interface PlatformKey {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  kid: string;
}

/** Reads the platform's key set from its one address. Given by the caller so a test can stub it; it throws JwtError (keys) on failure. */
export type FetchKeys = () => Promise<PlatformKey[]>;

/**
 * Parses the key set the platform answers. Keys that are not EC P-256 are left out.
 *
 * @param body the parsed JSON body
 * @throws JwtError (keys) naming the field when the shape is wrong
 */
export function parsePlatformKeys(body: unknown): PlatformKey[] {
  if (!isRecord(body) || !Array.isArray(body.keys)) throw new JwtError("keys", "key set: keys is missing or not a list");
  const keys: PlatformKey[] = [];
  for (const k of body.keys) {
    if (!isRecord(k) || k.kty !== "EC" || k.crv !== "P-256") continue;
    if (typeof k.x !== "string" || typeof k.y !== "string" || typeof k.kid !== "string") throw new JwtError("keys", "key set: a key has no x, y or kid");
    keys.push({ kty: "EC", crv: "P-256", x: k.x, y: k.y, kid: k.kid });
  }
  return keys;
}

/**
 * The default key reader: the one address, no redirect, no credential.
 *
 * @param address the platform's key set address; never one taken from a token
 * @param fetcher the fetch to use (the global one by default)
 * @param init the fetch options, passed on exactly. Without it each read refuses a redirect, sends no credential (for a runtime that allows
 * both) and is aborted after 15 s; with it there is no time limit but the caller's own
 * @returns a reader that throws JwtError (keys) when the set cannot be reached or read (an abort too), answers not ok, or is not a key set
 * @throws Error at once when the address is missing or empty
 */
export function platformKeyReader(address: string, fetcher: typeof fetch = fetch, init?: RequestInit): FetchKeys {
  if (!address) throw new Error("platformKeyReader: address (the key set address) is missing");
  return async () => {
    let res: Response;
    try {
      // the signal is made per read: a timed-out signal stays aborted
      res = await fetcher(address, init ?? { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    } catch (e) {
      throw new JwtError("keys", "the platform's keys could not be reached", { cause: e });
    }
    if (!res.ok) throw new JwtError("keys", `the platform's keys answered ${res.status}`);
    return parsePlatformKeys(await res.json().catch((e: unknown) => {
      throw new JwtError("keys", "the platform's keys are not JSON", { cause: e });
    }));
  };
}

/**
 * Holds the platform's key set for at most {@link JWKS_TTL_MS} by the given clock, and reads it again once when a token names a kid it does not hold.
 * Each call that needs a read makes its own; a failed read is not kept.
 * Pass the reader and, for a test, the clock in epoch ms.
 * Gotcha: a running read is never shared, because the Workers runtime does not let one request wait on I/O another request started (it can hang or be cancelled).
 */
export class KeyCache {
  private keys: PlatformKey[] = [];
  private at = 0;
  /** The reads are numbered as they start; `kept` is the number of the one whose set is held. */
  private started = 0;
  private kept = 0;
  constructor(
    private readonly read: FetchKeys,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * The key for a kid. An unknown kid reads the set again once (unless it was read in this same call), then decides.
   *
   * @param kid the key id the token names
   * @throws JwtError (keys) when the set cannot be read; (bad) when the kid is still unknown after one fresh read
   */
  async keyFor(kid: string): Promise<PlatformKey> {
    // a clock set back to before the read says nothing about the set's age, so it is read again. Limit: a clock set back by less keeps the set
    // that much longer than the 300 s
    const stale = this.now() - this.at >= JWKS_TTL_MS || this.now() < this.at;
    // each call looks in what its own read gave, so a read of another call can not change its answer
    const held = (stale ? await this.refresh() : this.keys).find((k) => k.kid === kid);
    if (held) return held;
    const fresh = stale ? undefined : (await this.refresh()).find((k) => k.kid === kid);
    if (!fresh) throw new JwtError("bad", "token header: kid is not a platform key");
    return fresh;
  }

  private async refresh(): Promise<PlatformKey[]> {
    const n = ++this.started;
    const keys = await this.read();
    // a read that started before the kept one is older news: its call still uses it, but it is not held
    if (n > this.kept) {
      this.keys = keys;
      this.at = this.now();
      this.kept = n;
    }
    return keys;
  }
}
