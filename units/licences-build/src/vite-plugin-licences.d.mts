// Types for vite-plugin-licences.mjs: new in this unit; the source file has no types.
import type { LicenceEntry, VendoredEntry } from "./licences-collect.mjs";

export interface LicencesOptions {
  /** Which package names are the host's own (private, no licence field) and so left off the list. Default `/^@kaigilb\/gilbplatformcode-/`: the library's own units. */
  firstParty?: RegExp;
  /** Patterns (on the path from dist/) of non-code files the host's own build makes, accepted without a licence row. ADDED to the plugin's own list, never replacing it. Default none. */
  ownGenerated?: RegExp[];
}

/** The plugin object: written out so Vite is not needed to read this file (a test checks it is assignable to Vite's Plugin). */
export interface LicencesPlugin {
  name: string;
  config(config: unknown, env: { command: string }): void;
  configResolved(resolved: { root: string; base: string; build?: { outDir?: string } }): void;
  generateBundle(this: { emitFile(file: { type: "asset"; fileName: string; source: Buffer }): unknown }, options: unknown, bundle: Record<string, unknown>): void;
  writeBundle(): void;
  configureServer(server: unknown): void;
}

/** The file's name, at the root of dist/ and of the dev server. */
export const LICENCES_FILE: string;
export function vendoredEntries(root: string): VendoredEntry[];
export function checkShippedFiles(args: { root: string; outDir: string; list: { name: string }[]; originals: Map<string, string[]>; ownGenerated?: RegExp[] }): void;
export function browserPackages(root: string, bundleIds: string[], firstParty?: RegExp): LicenceEntry[];
export function licencesPlugin(options?: LicencesOptions): LicencesPlugin;
