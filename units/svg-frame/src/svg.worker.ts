// The SVG viewer's Worker. The frame makes it from a blob and sends it the file; it answers with RGBA pixels.
// It does only five things itself: the messages, the fonts it hands the renderer, the bounds on the file's bytes (svgBounds.ts), the `requiredFeatures` attribute (svgRequiredFeatures.ts) and the pixel cap. The drawing is svgRender.resvg.ts.
// It runs on its own thread, so a picture that makes the renderer slow, or ask for a great deal of memory, never holds up the frame or the app
// (the frame stops the worker after a time limit).
import { boundSvg } from "@kaigilb/gilbplatformcode-svg-bound";
import { ALL_FACES } from "@kaigilb/gilbplatformcode-svg-note";
import { dropRequiredFeatures } from "@kaigilb/gilbplatformcode-svg-note";
import { fitSize, type DrawBox } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { init, intrinsicSize, memoryBytes, render } from "./svgRender.resvg";

export type RenderMessage = {
  op: "render";
  svg: ArrayBuffer;
  box: DrawBox;
  /** The wasm and the fonts: sent with the first render of a worker only. */
  assets?: Record<string, ArrayBuffer>;
};
export type RenderAnswer =
  | { ok: true; width: number; height: number; cssWidth: number; cssHeight: number; rgba: ArrayBuffer; wasmBytes: number }
  | { ok: false; error: "unreadable" | "too-big" | "failed" };

/** The font files, in the order the renderer is given them (the ones the frame fetched; a picture with no text has none). */
export const FONT_NAMES = ALL_FACES;

const scope = self as unknown as {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage: (m: unknown, t?: Transferable[]) => void;
};
let started = false;

async function load(assets: Record<string, ArrayBuffer> | undefined): Promise<boolean> {
  if (started) return true;
  const wasm = assets?.["resvg.wasm"];
  if (!wasm) return false;
  await init(wasm, FONT_NAMES.map((n) => assets[n]).filter((b): b is ArrayBuffer => b instanceof ArrayBuffer));
  started = true;
  return true;
}

/** One render: the size comes from the picture's own header and the box, with the cap; the renderer is never asked for more. */
export async function answer(m: RenderMessage): Promise<RenderAnswer> {
  if (!(await load(m.assets))) return { ok: false, error: "failed" };
  // Before the renderer sees a byte: gzip opened within the limit, entities and pictures inside counted (svgBounds.ts).
  const bounded = await boundSvg(new Uint8Array(m.svg));
  if (typeof bounded === "string") return { ok: false, error: bounded };
  // A browser takes `requiredFeatures` as always true; resvg does not (svgRequiredFeatures.ts): the attribute is taken off, the rest is untouched.
  const bytes = dropRequiredFeatures(bounded);
  const own = intrinsicSize(bytes);
  const size = fitSize(own.width, own.height, m.box);
  const r = await render(bytes, size.width, size.height);
  if ("error" in r) return { ok: false, error: r.error === "unreadable" || r.error === "too-big" ? r.error : "failed" };
  // The screen size follows the pixels' own proportions, so a picture is never stretched.
  const cssWidth = size.cssWidth;
  const cssHeight = (size.cssWidth * r.height) / r.width;
  return { ok: true, width: r.width, height: r.height, cssWidth, cssHeight, rgba: r.rgba.buffer as ArrayBuffer, wasmBytes: memoryBytes() };
}

scope.onmessage = (e: MessageEvent) => {
  const m = e.data as RenderMessage | null;
  if (!m || m.op !== "render" || !(m.svg instanceof ArrayBuffer)) {
    scope.postMessage({ ok: false, error: "failed" } satisfies RenderAnswer);
    return;
  }
  answer(m).then(
    (a) => scope.postMessage(a, a.ok ? [a.rgba] : []),
    () => scope.postMessage({ ok: false, error: "failed" } satisfies RenderAnswer),
  );
};
