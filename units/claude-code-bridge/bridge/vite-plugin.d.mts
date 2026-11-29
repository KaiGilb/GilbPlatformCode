import type { Plugin } from "vite";
export const BRIDGE_FILE_NAME: string;
export const BRIDGE_SOURCE: string;
/** The bridge source with DEFAULT_ALLOWED_ORIGINS set to the given origins. Throws on an invalid origin or if the line is not found exactly once. */
export function injectDefaultAllowedOrigins(source: string, origins?: readonly string[]): string;
/** The exact bytes a build serves: the bridge source with its injected lines set (`shipOrigin`: the one origin whose pairing may approve a ship; absent = the bridge refuses every ship). */
export function injectBridge(source: string, o?: { allowedOrigins?: readonly string[]; updateOrigin?: string; updateKeys?: readonly { id: string; key: string }[]; shipOrigin?: string; signRemote?: string; liveSigUrl?: string; platformRemote?: string }): string;
export function claudeCodeBridgeFile(opts?: { defaultAllowedOrigins?: readonly string[]; updateOrigin?: string; updateKeys?: readonly { id: string; key: string }[]; shipOrigin?: string; signRemote?: string; liveSigUrl?: string; platformRemote?: string }): Plugin;
