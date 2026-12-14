// Types for licences-collect.mjs: new in this unit; the source file has no types.
/** One entry of the list: a package, or a part we ship by hand. `text` is the licence and notice text. */
export interface LicenceEntry {
  name: string;
  version: string;
  license: string;
  source: string;
  text: string;
  /** The npm package a vendored entry stands for (it takes that package's place in the list). */
  replaces?: string | undefined;
  /** The package or file a part comes in, for parts that are no npm package of their own. */
  inside?: string | undefined;
}
/** A part made by hand (see vite-plugin-licences.mjs `vendoredEntries`): an entry that may also say which dist files it covers. */
export interface VendoredEntry extends LicenceEntry {
  covers?: RegExp | null | undefined;
}
export const ALLOWED: Set<string>;
export const MPL_ONLY: Set<string>;
/** The default for the `firstParty` option: the library's own packages (`@kaigilb/gilbplatformcode-*`). */
export const FIRST_PARTY: RegExp;
/** The function the frames plugin's `onBrowserFiles` option is given: it notes module ids and copied-file paths for the licence list. */
export function noteBrowserFiles(ids: string[]): void;
export function notedFiles(): string[];
export function packageDirOf(id: string): string | null;
export function licenceAllowed(expr: string | undefined | null, name?: string): boolean;
export function readPackage(dir: string): LicenceEntry;
export function collectPackages(ids: string[], root: string, vendored?: VendoredEntry[], firstParty?: RegExp): LicenceEntry[];
export function checkLicences(list: LicenceEntry[]): void;
export function licencesJson(list: LicenceEntry[]): string;
