// Types for vite-plugin-fileview-frames.mjs: new in this unit; the source file has no types.
/** A list of file or folder paths the build copies into the browser's files (what `onBrowserFiles` is called with). */
export type BrowserFiles = string[];

export interface FileviewFramesOptions {
  /** Where the viewer entries (`<viewer>.ts`) and workers (`<viewer>.worker.ts`) are looked for, relative to the Vite root. Default "src/fileview-frames". */
  framesDir?: string;
  /** Viewer name to the absolute path of its entry. When given, used instead of scanning `framesDir`. */
  entries?: Record<string, string>;
  /** Viewer name to the absolute path of its worker entry. When given, used instead of looking for `<viewer>.worker.ts` in `framesDir`. */
  workers?: Record<string, string>;
  /** Where the Liberation Sans fonts are read, relative to the Vite root. Default "vendor/fonts/liberation-2.1.5/". */
  fontsDir?: string;
  /** Called with the module ids of each production viewer chunk, and with the copied files of each viewer. When absent, nothing is noted. */
  onBrowserFiles?: (files: string[]) => unknown;
}

export interface FrameEntry { viewer: string; file: string }
export interface FrameFile { url: string; sha256: string | null }
export interface FrameRecord { js: FrameFile; assets: Record<string, FrameFile>; lazy: FrameFile | null }
export interface NoticePart { text?: string; file?: string }

/** The plugin object: written out so Vite is not needed to read this file (a test checks it is assignable to Vite's Plugin). */
export interface FileviewFramesPlugin {
  name: string;
  config(config: unknown, env: { command: string }): void;
  configResolved(resolved: { root: string; base: string }): void;
  resolveId(id: string): string | null;
  buildStart(this: { emitFile(file: { type: "asset"; fileName: string; source: Buffer }): unknown }): Promise<void>;
  load(id: string): Promise<string | null>;
  configureServer(server: unknown): void;
}

export const FRAMES_DIR: string;
export const LIBERATION_FILES: Record<string, string>;
export function liberationFiles(dir?: string): Record<string, string>;
export const STATIC_FILES: Record<string, Record<string, string>>;
export const NOTICE_FILES: Record<string, Record<string, NoticePart[]>>;
export function noticeFiles(dir?: string): Record<string, Record<string, NoticePart[]>>;
export const LAZY_DIRS: Record<string, { dir: string; exts: string[] }[]>;
export function lazyDirs(dir?: string): Record<string, { dir: string; exts: string[] }[]>;

export function listFrameEntries(root: string, framesDir?: string, entries?: Record<string, string> | null): FrameEntry[];
export function buildFrameEntry(root: string, entry: string, mode?: string, format?: string, onBrowserFiles?: (files: string[]) => unknown): Promise<Buffer>;
export function classicWorkerFromModule(code: Uint8Array | string): Buffer;
export function workerEntry(root: string, viewer: string, framesDir?: string, workers?: Record<string, string> | null): string | null;
export function lazyFiles(root: string, viewer: string, fontsDir?: string): Map<string, string>;
export function noticeText(root: string, parts: NoticePart[]): Buffer;
export function staticBytes(viewer: string, name: string, file: string): Buffer | Uint8Array;
export function fileviewFrames(options?: FileviewFramesOptions): FileviewFramesPlugin;
