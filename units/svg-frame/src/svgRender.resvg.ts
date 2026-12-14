// The SVG renderer: the ONE file that knows resvg. Swap this file (and the file names in STATIC_FILES for `svg` in
// scripts/vite-plugin-fileview-frames.mjs) to change the renderer; svg.worker.ts and svg.ts do not change.
// What a replacement must give: init(wasm, fonts), intrinsicSize(bytes) and render(bytes, width, height) with the same shapes as here.
// (ThorVG, @thorvg/webcanvas, needs only its wasm and ONE font face; this file loads four Liberation Sans faces for resvg.)
// resvg's licence is MPL-2.0: its text and source address ship in dist/assets/fileview-svg-LICENSE.txt (see NOTICES in the plugin).
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { DEFAULT_SIZE, overCap } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { unpremultiply } from "./svg.pixels";

export type Rendered = { width: number; height: number; rgba: Uint8ClampedArray } | { error: string };

/** The font family resvg uses for text with no usable family of its own. */
const FAMILY = "Liberation Sans";
let fonts: Uint8Array[] = [];
let ready: Promise<void> | null = null;
let memory: WebAssembly.Memory | null = null;

/** Starts the wasm and keeps a hold of its memory (the library does not give it out). The global is put back at once. */
async function startWasm(wasm: ArrayBuffer): Promise<void> {
  const real = WebAssembly.instantiate;
  (WebAssembly as { instantiate: unknown }).instantiate = async (...a: unknown[]) => {
    const r = await (real as (...x: unknown[]) => Promise<WebAssembly.Instance | WebAssembly.WebAssemblyInstantiatedSource>).apply(WebAssembly, a);
    const instance = "instance" in r ? r.instance : r;
    const m = (instance.exports as { memory?: unknown }).memory;
    if (m instanceof WebAssembly.Memory) memory = m;
    return r;
  };
  try {
    await initWasm(wasm);
  } finally {
    (WebAssembly as { instantiate: unknown }).instantiate = real;
  }
}

/** Loads the wasm and keeps the fonts. Once per worker. */
export function init(wasm: ArrayBuffer, fontFiles: ArrayBuffer[]): Promise<void> {
  fonts = fontFiles.map((f) => new Uint8Array(f));
  ready ??= startWasm(wasm);
  return ready;
}

/** How much memory the wasm holds now, in bytes. It only ever grows (wasm memory never shrinks); 0 when it could not be read. */
export const memoryBytes = (): number => memory?.buffer.byteLength ?? 0;

/**
 * resvg's wasm has a memory maximum (scripts/resvg-memory-cap.mjs). Past it `memory.grow` fails, Rust's allocator aborts and the wasm traps:
 * a `WebAssembly.RuntimeError` ("unreachable"). That is the cap doing its work, so it is the "too big" line, not a failure. After a trap the
 * instance is not to be trusted (its `free` throws "recursive use of an object"): the frame stops the worker after any failed render.
 */
export const isTrap = (e: unknown): boolean => e instanceof WebAssembly.RuntimeError;

const UNIT: Record<string, number> = { "": 1, px: 1, pt: 96 / 72, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
const HEAD_BYTES = 65536;

/** The picture's own size from its root tag (a quick read, not a parse): width and height, else the viewBox, else 300 x 150. */
export function intrinsicSize(bytes: Uint8Array): { width: number; height: number } {
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, HEAD_BYTES));
  const tag = /<(?:[A-Za-z][\w.-]*:)?svg\b[^>]*>/i.exec(head)?.[0] ?? "";
  const num = (name: string): number | null => {
    const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([0-9.]+)\\s*([a-z%]*)\\s*["']`, "i").exec(tag);
    const unit = m?.[2]?.toLowerCase() ?? "";
    if (!m || unit === "%" || !(unit in UNIT)) return null;
    const v = parseFloat(m[1]!) * UNIT[unit]!;
    return v > 0 ? v : null;
  };
  const vb = /viewBox\s*=\s*["']\s*[-0-9.e]+[ ,]+[-0-9.e]+[ ,]+([0-9.e]+)[ ,]+([0-9.e]+)\s*["']/i.exec(tag);
  const width = num("width") ?? (vb ? parseFloat(vb[1]!) : DEFAULT_SIZE.width);
  const height = num("height") ?? (vb ? parseFloat(vb[2]!) : DEFAULT_SIZE.height);
  return { width: width > 0 ? width : DEFAULT_SIZE.width, height: height > 0 ? height : DEFAULT_SIZE.height };
}

type Options = ConstructorParameters<typeof Resvg>[1];
/** What resvg is given: our own fonts only (never the machine's, so a file draws the same everywhere), and the fit. */
export const optionsFor = (fitTo: NonNullable<Options>["fitTo"]): Options => ({
  font: { fontBuffers: fonts, defaultFontFamily: FAMILY, sansSerifFamily: FAMILY, loadSystemFonts: false },
  fitTo,
});

type Drawing = InstanceType<typeof Resvg>;

/** The size resvg will draw at: `width` wide, or `height` high when the picture's proportions are far taller than the box's. */
export function outputSize(r: { width: number; height: number }, width: number, height: number): { width: number; height: number; byHeight: boolean } {
  const tall = Math.round((r.height * width) / r.width);
  if (tall <= height * 1.5) return { width, height: Math.max(1, tall), byHeight: false };
  return { width: Math.max(1, Math.round((r.width * height) / r.height)), height, byHeight: true };
}

/** The picture, drawn to fit `width` x `height`. `init` must have finished. */
export async function render(svgBytes: Uint8Array, width: number, height: number): Promise<Rendered> {
  await ready;
  let r: Drawing;
  try {
    r = new Resvg(svgBytes, optionsFor({ mode: "width", value: width }));
  } catch (e) {
    return { error: isTrap(e) ? "too-big" : "unreadable" };
  }
  try {
    if (!(r.width > 0 && r.height > 0)) return { error: "unreadable" };
    const out = outputSize(r, width, height);
    if (overCap(out.width, out.height)) return { error: "too-big" };
    if (out.byHeight) {
      r.free();
      r = new Resvg(svgBytes, optionsFor({ mode: "height", value: height }));
    }
    const img = r.render();
    const rgba = new Uint8ClampedArray(img.pixels);
    unpremultiply(rgba); // resvg's pixels are premultiplied; ImageData wants straight alpha
    const done = { width: img.width, height: img.height, rgba };
    img.free();
    return done;
  } catch (e) {
    return { error: isTrap(e) ? "too-big" : "failed" };
  } finally {
    try {
      r.free();
    } catch {
      // After a trap `free` throws too; the worker is stopped, so there is nothing to keep.
    }
  }
}
