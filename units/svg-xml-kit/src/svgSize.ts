// The size an SVG is drawn at. Pure, so the frame, its worker and the tests use the one rule.
// The picture is fitted into the box (that is zoom 1), scaled by the person's zoom, and multiplied by the screen's pixel ratio;
// the pixels it holds are then capped, so no file and no zoom can ask the renderer for more memory than MAX_PIXELS x 4 bytes.

/** An SVG over this many bytes (as sent, or after a gzip is opened, with the pictures inside it) is not drawn: 5 MiB. */
export const SVG_MAX_BYTES = 5 * 1024 * 1024;
/** The most pixels one picture is drawn with (16 million: 64 MB of RGBA). */
export const MAX_PIXELS = 16_000_000;
/** The picture's own size when its root tag gives none. */
export const DEFAULT_SIZE = { width: 300, height: 150 };

export type DrawBox = { width: number; height: number; dpr: number; zoom: number };
export type DrawSize = {
  /** The pixels to draw: at most MAX_PIXELS in all. */
  width: number;
  height: number;
  /** The size on screen, in CSS pixels, before the cap (a capped picture is drawn with fewer pixels and shown at this size). */
  cssWidth: number;
  cssHeight: number;
};

const positive = (n: number, fallback: number): number => (Number.isFinite(n) && n > 0 ? n : fallback);

/** The size to draw a picture of intrinsic size (iw, ih) at, for this box and zoom, with the pixel cap applied. */
export function fitSize(iw: number, ih: number, box: DrawBox, maxPixels: number = MAX_PIXELS): DrawSize {
  const w0 = positive(iw, DEFAULT_SIZE.width);
  const h0 = positive(ih, DEFAULT_SIZE.height);
  const dpr = positive(box.dpr, 1);
  const fit = Math.min(positive(box.width, 800) / w0, positive(box.height, 600) / h0);
  const scale = fit * positive(box.zoom, 1);
  const cssWidth = Math.max(1, w0 * scale);
  const cssHeight = Math.max(1, h0 * scale);
  let width = Math.max(1, Math.round(cssWidth * dpr));
  let height = Math.max(1, Math.round(cssHeight * dpr));
  if (width * height > maxPixels) {
    const shrink = Math.sqrt(maxPixels / (width * height));
    width = Math.max(1, Math.floor(width * shrink));
    height = Math.max(1, Math.floor(height * shrink));
    // One side at its floor of 1 can leave the other too long; the area, not the shape, is what the cap is about.
    if (width * height > maxPixels) height = Math.max(1, Math.floor(maxPixels / width));
  }
  return { width, height, cssWidth, cssHeight };
}

/** True when a picture of this size is over the cap. */
export const overCap = (width: number, height: number, maxPixels: number = MAX_PIXELS): boolean => !(width * height <= maxPixels);
