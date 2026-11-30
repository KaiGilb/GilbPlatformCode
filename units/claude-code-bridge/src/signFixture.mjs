// Shared fixture for the signing tests (redesign: no worktree, no child). It builds, in a temp folder and with local bare repositories standing in for BOTH remotes
// (the app repository and GilbPlatformCode), a pull-request commit that carries a vendored bridge package (a real .tgz made here, a ustar writer that can also make
// hostile archives), its package-lock.json integrity, SOURCE, bridge-update-keys.json and the platform commit SOURCE names. Throwaway keys are made at test time.
// Nothing here touches the network or a real key; no secret-shaped literal is written out.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, execFileSync } from "node:child_process";
import * as W from "./signCommit.ts";
import { injectBridge } from "./bridgeInject.ts";

export const BRANCH = "vendor/bridge-0-4-3";
export const VERSION = "0.4.3";
export const ORIGIN_URL = "https://app.example.test";
export const ALLOWED = ["http://localhost:5197", "https://app.example.test"];
export const LIVE_URL = "https://live.example.test/claude-code-bridge.json";
export const VENDOR_DIR = "vendor/gilbplatformcode-claude-code-bridge";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
/** The built plugin: its injector block is what a real vendored package carries, and its hash is what the real bridge was built with. */
export const BUILT_PLUGIN = fs.readFileSync(path.join(HERE, "..", "bridge", "vite-plugin.mjs"), "utf8");
export const sha256Hex = (b) => crypto.createHash("sha256").update(b).digest("hex");
export const INJECTOR_SHA = sha256Hex(W.injectorBlockOf(BUILT_PLUGIN));

/** A small stand-in for the bridge file: the lines the injector needs, and the build line. */
export const bridgeText = (version = VERSION, extra = "") => `// stand-in bridge ${version}\nexport const BRIDGE_BUILD = "${version}";\nexport const DEFAULT_ALLOWED_ORIGINS = [];\nexport const UPDATE_ORIGIN = "";\nexport const UPDATE_KEYS = [];\n${extra}`;

export const makeTmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "signfx-")));
export const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

/** A throwaway ed25519 key pair: the private PEM text and the pin the bridge would hold for it. Made at test time, never stored. */
export function throwawayKey(id = "bu1") {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
  return { pem: privateKey.export({ format: "pem", type: "pkcs8" }), pin: { id, key: raw }, publicKey };
}

// --- A ustar writer, hostile on request ------------------------------------------------------------------------------------

const oct = (n, width) => n.toString(8).padStart(width - 1, "0") + "\0";
/** One tar entry (header + padded data). Every field can be overridden to make a hostile archive. */
export function tarEntry({ name, data = Buffer.alloc(0), type = "0", size, linkname = "", prefix = "", magic = "ustar\0", badChecksum = false }) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, "latin1"); h.write("0000644\0", 100); h.write("0000000\0", 108); h.write("0000000\0", 116);
  h.write(oct(size ?? body.length, 12), 124); h.write(oct(0, 12), 136);
  h.fill(0x20, 148, 156); h.write(type, 156, 1, "latin1"); h.write(linkname, 157, 100, "latin1"); h.write(magic, 257, 6, "latin1"); h.write("00", 263); h.write(prefix, 345, 155, "latin1");
  let sum = 0; for (const b of h) sum += b;
  h.write(badChecksum ? "0000000\0" : oct(sum, 7).slice(0, 6) + "\0", 148, 7, "latin1"); h[155] = 0x20;
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([h, body, pad]);
}
/** A gzip of these entries plus the end marker (`end` zero blocks) and optional trailing bytes. */
export function makeTgz(entries, { end = 2, trailing = Buffer.alloc(0) } = {}) {
  return zlib.gzipSync(Buffer.concat([...entries, Buffer.alloc(512 * end), trailing]));
}
/** The entries of a package folder: package.json, README, the bridge file and the plugin. `extra` adds raw entries. */
export function packageEntries({ bridge = bridgeText(), plugin = BUILT_PLUGIN, version = VERSION, name = W.PACKAGE_NAME, extra = [] } = {}) {
  return [
    tarEntry({ name: "package/package.json", data: JSON.stringify({ name, version }) }), tarEntry({ name: "package/README.md", data: "readme\n" }),
    tarEntry({ name: "package/bridge/bridge.mjs", data: bridge }), tarEntry({ name: "package/bridge/vite-plugin.mjs", data: plugin }), ...extra,
  ];
}
export const integrityOf = (tgz) => "sha512-" + crypto.createHash("sha512").update(tgz).digest("base64");

// --- The two repositories ------------------------------------------------------------------------------------------------

function gitIn(tmp) {
  const gcfg = path.join(tmp, "gitconfig-fixture");
  fs.writeFileSync(gcfg, "[user]\n\tname = T\n\temail = t@example.test\n[init]\n\tdefaultBranch = main\n[uploadpack]\n\tallowAnySHA1InWant = true\n");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: "1" };
  return (cwd, ...a) => execFileSync("git", a, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * Builds the world of one signing. Options:
 *  bridge, plugin, version      what the vendored package holds (defaults: a good stand-in)
 *  tgz                          a ready archive to use instead (for hostile archives)
 *  platformBridge               what GilbPlatformCode has at the SOURCE commit (default: the same bridge text)
 *  sourceOnMain                 false: SOURCE names a commit that exists on the platform but only on a side branch
 *  source                       the text of SOURCE (default: the platform commit)
 *  integrity, lockVersion, lock the lock entry (integrity wrong, version wrong, or the whole lock text)
 *  keys                         the text of bridge-update-keys.json, or a function of the throwaway key giving it (default: the bridge's own keys)
 *  mutate({ g, seed, write })   a hook run in the pull-request commit just before it is made (symlinks, submodules)
 *  mainSigVersion               the version in main's signature file (default 0.4.1)
 *  history, sourceIndex         the platform main commits that change the bridge file (texts, oldest first) and which one SOURCE names (default: the package's own text, once)
 *  unitExtra                    more files in the platform unit (a map of relative path to text), for extra package files
 *  afterHistory({ g, seed, write, putUnit })  a hook on the platform seed after the history commits, before the push; it may return { source } to name another SOURCE commit
 */
export function makeWorld(parent, o = {}) {
  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, "w-")); // a world of its own, so one test can make several
  const g = gitIn(tmp);
  const key = throwawayKey();
  const version = o.version ?? VERSION;
  const bridge = o.bridge ?? bridgeText(version);
  // --- GilbPlatformCode: the unit's files as the package holds them (every file of the package must be the commit's file) ---
  const plugin = o.plugin ?? BUILT_PLUGIN;
  const unitFiles = (bridgeTxt) => ({ "package.json": JSON.stringify({ name: W.PACKAGE_NAME, version }), "README.md": "readme\n", "bridge/bridge.mjs": bridgeTxt, "bridge/vite-plugin.mjs": o.platformPlugin ?? plugin, ...(o.unitExtra ?? {}) });
  const putUnit = (seed, bridgeTxt) => { for (const [rel, txt] of Object.entries(unitFiles(bridgeTxt))) write(seed, `units/claude-code-bridge/${rel}`, txt); };
  const pOrigin = path.join(tmp, "platform-origin.git"), pSeed = path.join(tmp, "platform-seed");
  fs.mkdirSync(pOrigin); g(pOrigin, "init", "--bare", "-b", "main");
  fs.mkdirSync(pSeed); g(pSeed, "init", "-b", "main");
  write(pSeed, "README.md", "platform\n"); g(pSeed, "add", "."); g(pSeed, "commit", "-m", "first");
  g(pSeed, "remote", "add", "origin", pOrigin);
  let sideCommit = null;
  const shas = [];
  let afterResult = null;
  if (o.sourceOnMain === false) {
    g(pSeed, "checkout", "-b", "side"); putUnit(pSeed, o.platformBridge ?? bridge); g(pSeed, "add", "."); g(pSeed, "commit", "-m", "side");
    sideCommit = g(pSeed, "rev-parse", "HEAD"); g(pSeed, "push", "origin", "side"); g(pSeed, "checkout", "main");
    write(pSeed, "other.txt", "x\n"); g(pSeed, "add", "."); g(pSeed, "commit", "-m", "main moves on");
  } else {
    // `history`: the texts of the bridge file, oldest first, one commit each (default: just the package's own); SOURCE is `sourceIndex` of them (default the newest)
    for (const [i, txt] of (o.history ?? [o.platformBridge ?? bridge]).entries()) { putUnit(pSeed, txt); g(pSeed, "add", "."); g(pSeed, "commit", "-m", `bridge ${i}`); shas.push(g(pSeed, "rev-parse", "HEAD")); }
    if (o.afterHistory) afterResult = o.afterHistory({ g, seed: pSeed, write: (r, t) => write(pSeed, r, t), putUnit: (txt) => putUnit(pSeed, txt) }) ?? null;
  }
  g(pSeed, "push", "origin", "main");
  const platformCommit = sideCommit ?? afterResult?.source ?? shas[o.sourceIndex ?? shas.length - 1];
  const mainCommit = g(pSeed, "rev-parse", "main");
  // --- the app repository ---
  const tgz = o.tgz ?? makeTgz(packageEntries({ bridge, plugin, version }));
  const aOrigin = path.join(tmp, "app-origin.git"), aSeed = path.join(tmp, "app-seed");
  fs.mkdirSync(aOrigin); g(aOrigin, "init", "--bare", "-b", "main");
  fs.mkdirSync(aSeed); g(aSeed, "init", "-b", "main");
  write(aSeed, "public/claude-code-bridge.sig.json", JSON.stringify({ version: o.mainSigVersion ?? "0.4.1" }));
  g(aSeed, "add", "."); g(aSeed, "commit", "-m", "main");
  g(aSeed, "remote", "add", "origin", aOrigin); g(aSeed, "push", "origin", "main");
  g(aSeed, "checkout", "-b", BRANCH);
  const tgzName = `kaigilb-gilbplatformcode-claude-code-bridge-${version}.tgz`;
  fs.mkdirSync(path.join(aSeed, VENDOR_DIR), { recursive: true });
  fs.writeFileSync(path.join(aSeed, VENDOR_DIR, tgzName), tgz);
  write(aSeed, `${VENDOR_DIR}/SOURCE`, o.source ?? `${platformCommit}\n`);
  write(aSeed, "bridge-update-keys.json", typeof o.keys === "function" ? o.keys(key) : o.keys ?? JSON.stringify([key.pin]));
  write(aSeed, "package-lock.json", o.lock ?? JSON.stringify({ lockfileVersion: 3, packages: { "": {}, [`node_modules/${W.PACKAGE_NAME}`]: { version: o.lockVersion ?? version, resolved: `file:${VENDOR_DIR}/${tgzName}`, integrity: o.integrity ?? integrityOf(tgz) } } }));
  g(aSeed, "add", "-A");
  o.mutate?.({ g, seed: aSeed, write: (r, t) => write(aSeed, r, t), tgzName }); // after the add, so an index entry it makes (symlink, submodule) is what is committed
  g(aSeed, "commit", "-m", "pr"); g(aSeed, "push", "origin", BRANCH);
  const sha = g(aSeed, "rev-parse", "HEAD");
  return { tmp, key, version, bridge, tgz, sha, app: { origin: aOrigin, seed: aSeed }, platform: { origin: pOrigin, seed: pSeed, commit: platformCommit, main: mainCommit, side: sideCommit }, g };
}

export const liveFetch = (version) => async () => ({ ok: true, text: async () => JSON.stringify({ version }) });
/** The host-written values the injector gets in these tests (the bridge's own keys are the throwaway pin). */
export const injectOf = (w, over = {}) => ({ allowedOrigins: ALLOWED, updateOrigin: ORIGIN_URL, updateKeys: [w.key.pin], ...over });

/** The config of a signing on this world. `spawnImpl` lets a test watch what is started. */
export function cfgOf(w, over = {}, { spawnImpl = spawn, gitOpts = {} } = {}) {
  const tmp = w.tmp;
  const homeDir = path.join(tmp, "sign-home");
  return {
    repoDir: path.join(tmp, "sign", "gilbapp.git"), platformDir: path.join(tmp, "sign", "platform.git"), homeDir,
    remote: w.app.origin, platformRemote: w.platform.origin,
    run: W.realGit(spawnImpl, { homeDir, allowFile: true, ...gitOpts }),
    injector: { inject: injectBridge, sha256: INJECTOR_SHA }, inject: injectOf(w),
    liveSigUrl: LIVE_URL, fetchImpl: liveFetch("0.4.2"), ...over,
  };
}
export const argsOf = (w, over = {}) => ({ branch: BRANCH, sha: w.sha, version: w.version, ...over });
/** What the bytes must be, worked out here by the independent route: the same injector on the same text. */
export const expectedBytes = (w, inject = injectOf(w)) => Buffer.from(injectBridge(w.bridge, inject), "utf8");
