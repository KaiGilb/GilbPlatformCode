// Shared by the trap tests (svgRender.trap.test.ts, svg.worker.trap.test.ts, svg.worker.fresh.test.ts). Each of those is its own file because
// the resvg library starts its wasm once per module, and vitest gives every file its own: one file is one worker.
import fs from "node:fs";
import path from "node:path";
import { capMemory } from "@kaigilb/gilbplatformcode-fileview-frames-plugin/resvg-memory-cap";

const ROOT = path.resolve(__dirname, "..");
export const FONT_FILES = ["Regular", "Bold", "Italic", "BoldItalic"].map((f) => `test/fixtures/fonts/LiberationSans-${f}.ttf`);
export const ab = (file: string): ArrayBuffer => {
  const b = fs.readFileSync(path.join(ROOT, file));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
/** 256 pages = 16 MiB of memory: a 3000 x 3000 picture (36 MB of pixels) cannot be drawn, a 100 x 100 one can. */
export const SMALL_CAP_PAGES = 256;
export const smallCapWasm = (): ArrayBuffer => {
  const c = capMemory(new Uint8Array(ab("node_modules/@resvg/resvg-wasm/index_bg.wasm")), SMALL_CAP_PAGES);
  return c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength) as ArrayBuffer;
};
export const svg = (w: number, h: number): Uint8Array => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#3366cc"/></svg>`);
