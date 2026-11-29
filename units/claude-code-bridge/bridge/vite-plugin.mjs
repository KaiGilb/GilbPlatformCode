// Vite plugin: serve the bridge file from your app, so people can `curl` it from you (the commands from
// `bridgeCommands()` point at it). Plain JavaScript on purpose: Vite loads this before your config is compiled.
//
//   import { claudeCodeBridgeFile } from "gilb-claude-code/vite";
//   export default defineConfig({ plugins: [react(), claudeCodeBridgeFile()] });
//
// Build: emits `claude-code-bridge.mjs` next to your other assets (so it is listed with them and served wherever you
// host the build). Dev: answers `<base>claude-code-bridge.mjs` from the dev server. `<base>` is Vite's own `base`.
//
// The bridge ships with NO default origins. Pass yours: claudeCodeBridgeFile({ defaultAllowedOrigins: ["https://app.example.test"] }).
// They are written into the one `export const DEFAULT_ALLOWED_ORIGINS = [];` line of the served file, and each must pass
// the bridge's own `normalizeOrigin`.
//
// Self-update (bridge 0.3.16): `updateOrigin` (an https origin) and `updateKeys` ([{ id, key }], 32 raw bytes in base64) are written
// into the `UPDATE_ORIGIN` and `UPDATE_KEYS` lines the same way. Leave them out and that build cannot update itself.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin } = (() => { /* inlined from src/bridgeInject.ts by build-bridge.mjs; do not edit */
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
function normalizeOrigin(input) {
    const raw = String(input ?? "").trim();
    if (raw.includes('"'))
        throw new Error(`${JSON.stringify(raw)} is not an origin: an origin never contains a quote mark.`);
    if (!raw || raw.includes("*"))
        throw new Error(`"${raw}" is not an origin. Use the exact address of the app, for example https://app.example.com (no wildcard).`);
    let u;
    try {
        u = new URL(raw);
    }
    catch {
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
function injectDefaultAllowedOrigins(source, origins = []) {
    for (const o of origins) {
        if (normalizeOrigin(o) !== o)
            throw new Error(`"${o}" is not written the plain way.`);
    }
    const found = source.match(DEFAULT_LINE)?.length ?? 0;
    if (found !== 1)
        throw new Error(`Expected the line "export const DEFAULT_ALLOWED_ORIGINS = [];" exactly once in the bridge file, found ${found}.`);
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
/** An https address with no credentials, no spaces and no leading dash, or a thrown error naming `what`. */
function checkHttpsAddress(v, what) {
    let u = null;
    try {
        u = new URL(v);
    }
    catch { /* refused below */ }
    if (!u || u.protocol !== "https:" || u.username !== "" || u.password !== "" || /\s/.test(v) || v.startsWith("-"))
        throw new Error(`${what} "${v}" must be an https address with no credentials, for example https://app.example.test/repo.git.`);
    return v;
}
/** Throws a clear error for a bad update origin or key list. Returns the plain values to write. */
function checkUpdateOptions(o) {
    let origin = "";
    if (o.updateOrigin !== undefined && o.updateOrigin !== "") {
        let u = null;
        try {
            u = new URL(o.updateOrigin);
        }
        catch {
            /* refused below */
        }
        if (!u || u.protocol !== "https:" || u.origin !== o.updateOrigin)
            throw new Error(`updateOrigin "${o.updateOrigin}" must be an https origin with no path, for example https://app.example.test.`);
        origin = o.updateOrigin;
    }
    const keys = [];
    const seen = new Set();
    for (const k of o.updateKeys ?? []) {
        if (!k || typeof k.id !== "string" || !KEY_ID.test(k.id))
            throw new Error(`updateKeys: the id ${JSON.stringify(k?.id)} must be 1 to 32 characters of a-z, 0-9 and dash.`);
        if (seen.has(k.id))
            throw new Error(`updateKeys: the id "${k.id}" is listed twice.`);
        seen.add(k.id);
        if (typeof k.key !== "string" || !KEY_B64.test(k.key) || Buffer.from(k.key, "base64").length !== 32 || Buffer.from(k.key, "base64").toString("base64") !== k.key)
            throw new Error(`updateKeys: the key "${k.id}" must be 32 raw bytes written as base64.`);
        keys.push({ id: k.id, key: k.key });
    }
    return { origin, keys };
}
const replaceOnce = (source, re, shown, line) => {
    const found = source.match(re)?.length ?? 0;
    if (found !== 1)
        throw new Error(`Expected the line "${shown}" exactly once in the bridge file, found ${found}.`);
    return source.replace(re, () => line);
};
/**
 * The exact bytes a build serves: the bridge source with its three injected lines set. `DEFAULT_ALLOWED_ORIGINS` as before;
 * `UPDATE_ORIGIN` and `UPDATE_KEYS` from `updateOrigin` and `updateKeys` (absent: left empty). Values are written with JSON.stringify.
 * Every line must be found exactly once, and every input is checked, or this throws. Pure: a signing script calls it to get the same bytes.
 */
function injectBridge(source, o = {}) {
    const { origin, keys } = checkUpdateOptions(o);
    let out = injectDefaultAllowedOrigins(source, o.allowedOrigins ?? []);
    if (o.shipOrigin !== undefined && o.shipOrigin !== "") {
        let u = null;
        try {
            u = new URL(o.shipOrigin);
        }
        catch { /* refused below */ }
        if (!u || u.protocol !== "https:" || u.origin !== o.shipOrigin)
            throw new Error(`shipOrigin "${o.shipOrigin}" must be an https origin with no path, for example https://app.example.test.`);
        out = replaceOnce(out, SHIP_ORIGIN_LINE, 'export const SHIP_ORIGIN = "";', `export const SHIP_ORIGIN = ${JSON.stringify(o.shipOrigin)};`);
    }
    if (o.signRemote !== undefined && o.signRemote !== "")
        out = replaceOnce(out, GILBAPP_REMOTE_LINE, 'export const GILBAPP_REMOTE = "";', `export const GILBAPP_REMOTE = ${JSON.stringify(checkHttpsAddress(o.signRemote, "signRemote"))};`);
    if (o.liveSigUrl !== undefined && o.liveSigUrl !== "")
        out = replaceOnce(out, LIVE_SIG_URL_LINE, 'export const LIVE_SIG_URL = "";', `export const LIVE_SIG_URL = ${JSON.stringify(checkHttpsAddress(o.liveSigUrl, "liveSigUrl"))};`);
    if (o.platformRemote !== undefined && o.platformRemote !== "")
        out = replaceOnce(out, PLATFORM_REMOTE_LINE, 'export const PLATFORM_REMOTE = "";', `export const PLATFORM_REMOTE = ${JSON.stringify(checkHttpsAddress(o.platformRemote, "platformRemote"))};`);
    out = replaceOnce(out, UPDATE_ORIGIN_LINE, 'export const UPDATE_ORIGIN = "";', `export const UPDATE_ORIGIN = ${JSON.stringify(origin)};`);
    out = replaceOnce(out, UPDATE_KEYS_LINE, "export const UPDATE_KEYS = [];", `export const UPDATE_KEYS = ${JSON.stringify(keys)};`);
    return out;
}

return { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin };
})();
/** The name the file is served under. `bridgeCommands()` builds its URL from the same name. */
export const BRIDGE_FILE_NAME = "claude-code-bridge.mjs";
/** The bridge inside this package. */
export const BRIDGE_SOURCE = fileURLToPath(new URL("./bridge.mjs", import.meta.url));
export { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin };
/** @returns {import("vite").Plugin} */
export function claudeCodeBridgeFile(opts = {}) {
    const inject = { allowedOrigins: opts.defaultAllowedOrigins ?? opts.allowedOrigins ?? [], updateOrigin: opts.updateOrigin, updateKeys: opts.updateKeys, shipOrigin: opts.shipOrigin, signRemote: opts.signRemote, liveSigUrl: opts.liveSigUrl, platformRemote: opts.platformRemote };
    // Refuse a bad origin or key at start-up, before any file is read.
    injectBridge('export const DEFAULT_ALLOWED_ORIGINS = [];\nexport const UPDATE_ORIGIN = "";\nexport const SHIP_ORIGIN = "";\nexport const GILBAPP_REMOTE = "";\nexport const LIVE_SIG_URL = "";\nexport const PLATFORM_REMOTE = "";\nexport const UPDATE_KEYS = [];', inject);
    const file = () => Buffer.from(injectBridge(readFileSync(BRIDGE_SOURCE, "utf8"), inject), "utf8");
    let base = "/";
    return {
        name: "gilb-claude-code-bridge-file",
        configResolved(config) {
            base = config.base.startsWith("/") ? config.base.replace(/\/*$/, "/") : "/";
        },
        configureServer(server) {
            server.middlewares.use(`${base}${BRIDGE_FILE_NAME}`, (_req, res) => {
                res.setHeader("content-type", "text/javascript; charset=utf-8");
                res.end(file());
            });
        },
        generateBundle() {
            this.emitFile({ type: "asset", fileName: BRIDGE_FILE_NAME, source: file() });
        },
    };
}
