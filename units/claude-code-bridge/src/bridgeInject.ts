/**
 * The injector: the one pure function that decides the exact bytes a host serves as its bridge file (the bridge source with its host-written lines set).
 *
 * WHY IT IS ITS OWN FILE: two programs must run the SAME injector. The Vite plugin (vitePlugin.ts) serves and emits the file with it, and the running bridge
 * (bridge.sign, signCommit.ts) works out the hash of the next file with it. scripts/build-bridge.mjs inlines this file as one marked block into both
 * bridge.mjs and vite-plugin.mjs, and writes the block's sha256 into bridge.mjs (INJECTOR_SHA256). Injector skew rule: a bridge signs a pull request's vendored
 * package only if the package's vite-plugin.mjs holds a block with that same sha256; if not, it refuses with "injector changed - install a bridge release with it
 * first". The names this file exports are listed in the import lines of bridge.ts and vitePlugin.ts, which must be identical.
 *
 * Imports: none. `normalizeOrigin`, which the injector calls, lives here too, so the hash covers everything the injector runs (bridge.ts and the plugin export it from here).
 */

/**
 * One browser origin the person is allowing, checked strictly: `https://host[:port]`, or `http://` for this computer only
 * (localhost, 127.0.0.1, [::1]). No path, no query, no wildcard, no credentials. Returns the canonical origin string.
 * Throws an Error whose message is a sentence for the person. ⛔ There is no way to say "any origin".
 */
export function normalizeOrigin(input: unknown) {
  const raw = String(input ?? "").trim();
  if (raw.includes('"')) throw new Error(`${JSON.stringify(raw)} is not an origin: an origin never contains a quote mark.`);
  if (!raw || raw.includes("*")) throw new Error(`"${raw}" is not an origin. Use the exact address of the app, for example https://app.example.com (no wildcard).`);
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`"${raw}" is not an origin. Use the exact address of the app, for example https://app.example.com.`);
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) {
    throw new Error(`"${raw}" must be https:// (http:// is accepted only for localhost, 127.0.0.1 and [::1]).`);
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) {
    throw new Error(`"${raw}" is not an origin: give only scheme, host and port, for example ${u.origin}.`);
  }
  if (raw.replace(/\/+$/, "") !== u.origin) {
    throw new Error(`"${raw}" is not written the plain way (lower case, no default port). Write it as ${u.origin}.`);
  }
  return u.origin;
}

const DEFAULT_LINE = /^export const DEFAULT_ALLOWED_ORIGINS = \[\];$/gm;

/**
 * The bridge source with `DEFAULT_ALLOWED_ORIGINS` set to the given origins. Each origin is checked with the bridge's own
 * `normalizeOrigin` (and must already be written the way it returns it). Throws if the one line is not found exactly once.
 */
export function injectDefaultAllowedOrigins(source: string, origins: readonly string[] = []): string {
  for (const o of origins) {
    if (normalizeOrigin(o) !== o) throw new Error(`"${o}" is not written the plain way.`);
  }
  const found = source.match(DEFAULT_LINE)?.length ?? 0;
  if (found !== 1) throw new Error(`Expected the line "export const DEFAULT_ALLOWED_ORIGINS = [];" exactly once in the bridge file, found ${found}.`);
  const line = `export const DEFAULT_ALLOWED_ORIGINS = [${origins.map((o) => JSON.stringify(o)).join(", ")}];`;
  return source.replace(DEFAULT_LINE, () => line);
}

const UPDATE_ORIGIN_LINE = /^export const UPDATE_ORIGIN = "";$/gm;
const SHIP_ORIGIN_LINE = /^export const SHIP_ORIGIN = "";$/gm;
const UPDATE_KEYS_LINE = /^export const UPDATE_KEYS = \[\];$/gm;
const GILBAPP_REMOTE_LINE = /^export const GILBAPP_REMOTE = "";$/gm;
const LIVE_SIG_URL_LINE = /^export const LIVE_SIG_URL = "";$/gm;
const PLATFORM_REMOTE_LINE = /^export const PLATFORM_REMOTE = "";$/gm;
const KEY_ID = /^[a-z0-9-]{1,32}$/;
const KEY_B64 = /^[A-Za-z0-9+/]{43}=$/;

/** What the served bridge carries besides its allowed origins: where it fetches updates from, and the public keys it trusts for them. */
export interface InjectOptions {
  allowedOrigins?: readonly string[] | undefined;
  /** An https origin with no path (`https://app.example.test`). Absent: the line stays empty and the bridge cannot update itself. */
  updateOrigin?: string | undefined;
  /** Pinned ed25519 public keys: an id (`[a-z0-9-]{1,32}`, unique) and 32 raw bytes as base64. Absent or empty: the bridge cannot update itself. */
  updateKeys?: readonly { id: string; key: string }[] | undefined;
  /**
   * The one origin whose pairing may approve an approved action such as a ship (an https origin with no path). Written into the `SHIP_ORIGIN` line. Absent: the line
   * stays empty and the bridge refuses every ship (it fails closed), so a host that wants ships must set it.
   */
  shipOrigin?: string | undefined;
  /**
   * bridge.sign (0.4.3): the app repository the bridge clones (an https address, no credentials) and the live signed manifest it reads the live version from (an https address).
   * Written into the `GILBAPP_REMOTE` and `LIVE_SIG_URL` lines. Absent: the line stays empty and the bridge does not offer signing.
   */
  signRemote?: string | undefined;
  liveSigUrl?: string | undefined;
  /**
   * bridge.sign (0.4.3): the GilbPlatformCode repository the bridge fetches `main` from, to prove a vendored bridge was built from a commit on it (an https address, no
   * credentials). Written into the `PLATFORM_REMOTE` line. Absent: the line stays empty and the bridge does not offer signing.
   */
  platformRemote?: string | undefined;
}

/** An https address with no credentials, no spaces and no leading dash, or a thrown error naming `what`. */
function checkHttpsAddress(v: string, what: string): string {
  let u: URL | null = null;
  try { u = new URL(v); } catch { /* refused below */ }
  if (!u || u.protocol !== "https:" || u.username !== "" || u.password !== "" || /\s/.test(v) || v.startsWith("-")) throw new Error(`${what} "${v}" must be an https address with no credentials, for example https://app.example.test/repo.git.`);
  return v;
}

/** Throws a clear error for a bad update origin or key list. Returns the plain values to write. */
function checkUpdateOptions(o: InjectOptions): { origin: string; keys: { id: string; key: string }[] } {
  let origin = "";
  if (o.updateOrigin !== undefined && o.updateOrigin !== "") {
    let u: URL | null = null;
    try {
      u = new URL(o.updateOrigin);
    } catch {
      /* refused below */
    }
    if (!u || u.protocol !== "https:" || u.origin !== o.updateOrigin) throw new Error(`updateOrigin "${o.updateOrigin}" must be an https origin with no path, for example https://app.example.test.`);
    origin = o.updateOrigin;
  }
  const keys: { id: string; key: string }[] = [];
  const seen = new Set<string>();
  for (const k of o.updateKeys ?? []) {
    if (!k || typeof k.id !== "string" || !KEY_ID.test(k.id)) throw new Error(`updateKeys: the id ${JSON.stringify(k?.id)} must be 1 to 32 characters of a-z, 0-9 and dash.`);
    if (seen.has(k.id)) throw new Error(`updateKeys: the id "${k.id}" is listed twice.`);
    seen.add(k.id);
    if (typeof k.key !== "string" || !KEY_B64.test(k.key) || Buffer.from(k.key, "base64").length !== 32 || Buffer.from(k.key, "base64").toString("base64") !== k.key) throw new Error(`updateKeys: the key "${k.id}" must be 32 raw bytes written as base64.`);
    keys.push({ id: k.id, key: k.key });
  }
  return { origin, keys };
}

const replaceOnce = (source: string, re: RegExp, shown: string, line: string): string => {
  const found = source.match(re)?.length ?? 0;
  if (found !== 1) throw new Error(`Expected the line "${shown}" exactly once in the bridge file, found ${found}.`);
  return source.replace(re, () => line);
};

/**
 * The exact bytes a build serves: the bridge source with its three injected lines set. `DEFAULT_ALLOWED_ORIGINS` as before;
 * `UPDATE_ORIGIN` and `UPDATE_KEYS` from `updateOrigin` and `updateKeys` (absent: left empty). Values are written with JSON.stringify.
 * Every line must be found exactly once, and every input is checked, or this throws. Pure: a signing script calls it to get the same bytes.
 */
export function injectBridge(source: string, o: InjectOptions = {}): string {
  const { origin, keys } = checkUpdateOptions(o);
  let out = injectDefaultAllowedOrigins(source, o.allowedOrigins ?? []);
  if (o.shipOrigin !== undefined && o.shipOrigin !== "") {
    let u: URL | null = null;
    try { u = new URL(o.shipOrigin); } catch { /* refused below */ }
    if (!u || u.protocol !== "https:" || u.origin !== o.shipOrigin) throw new Error(`shipOrigin "${o.shipOrigin}" must be an https origin with no path, for example https://app.example.test.`);
    out = replaceOnce(out, SHIP_ORIGIN_LINE, 'export const SHIP_ORIGIN = "";', `export const SHIP_ORIGIN = ${JSON.stringify(o.shipOrigin)};`);
  }
  if (o.signRemote !== undefined && o.signRemote !== "") out = replaceOnce(out, GILBAPP_REMOTE_LINE, 'export const GILBAPP_REMOTE = "";', `export const GILBAPP_REMOTE = ${JSON.stringify(checkHttpsAddress(o.signRemote, "signRemote"))};`);
  if (o.liveSigUrl !== undefined && o.liveSigUrl !== "") out = replaceOnce(out, LIVE_SIG_URL_LINE, 'export const LIVE_SIG_URL = "";', `export const LIVE_SIG_URL = ${JSON.stringify(checkHttpsAddress(o.liveSigUrl, "liveSigUrl"))};`);
  if (o.platformRemote !== undefined && o.platformRemote !== "") out = replaceOnce(out, PLATFORM_REMOTE_LINE, 'export const PLATFORM_REMOTE = "";', `export const PLATFORM_REMOTE = ${JSON.stringify(checkHttpsAddress(o.platformRemote, "platformRemote"))};`);
  out = replaceOnce(out, UPDATE_ORIGIN_LINE, 'export const UPDATE_ORIGIN = "";', `export const UPDATE_ORIGIN = ${JSON.stringify(origin)};`);
  out = replaceOnce(out, UPDATE_KEYS_LINE, "export const UPDATE_KEYS = [];", `export const UPDATE_KEYS = ${JSON.stringify(keys)};`);
  return out;
}

