// Types for licences-bundled.mjs: new in this unit; the source file has no types.
/** A part that sits inside an npm package (or inside a file we copy) and is not a package of its own. */
export interface BundledRow {
  name: string;
  /** The npm package that brings it. */
  inside: string;
  /** SPDX; `AND` when two apply to one part. */
  license: string;
  source: string;
  /** Files under the root, joined in this order; `{ file, sections }` takes only those parts of a Markdown file. */
  texts: (string | { file: string; sections: string[] })[];
  /** The dist files the row accounts for: a pattern on the path from dist/; null when it is code inside a chunk. */
  covers: RegExp | null;
  evidence: string;
}
export function sectionOf(text: string, heading: string): string;
export const BUNDLED: BundledRow[];
export const OWN_GENERATED: RegExp[];
export function uncoveredFiles(args: {
  files: string[];
  originals: Map<string, string[]>;
  packageNames: Set<string>;
  rows: { covers?: RegExp | null | undefined }[];
  root: string;
  packageOf: (id: string) => string | null;
  ownGenerated?: RegExp[];
}): string[];
