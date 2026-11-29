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
import type { Plugin } from "vite";
import { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin } from "./bridgeInject.js";
import type { InjectOptions } from "./bridgeInject.js";
export type { InjectOptions };

/** The name the file is served under. `bridgeCommands()` builds its URL from the same name. */
export const BRIDGE_FILE_NAME = "claude-code-bridge.mjs";

/** The bridge inside this package. */
export const BRIDGE_SOURCE = fileURLToPath(new URL("./bridge.mjs", import.meta.url));

export { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin };

/** @returns {import("vite").Plugin} */
export function claudeCodeBridgeFile(opts: InjectOptions & { defaultAllowedOrigins?: readonly string[] | undefined } = {}): Plugin {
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
