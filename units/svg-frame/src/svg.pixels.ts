// Pixel work for the SVG worker that does not touch resvg. resvg's `pixels` are premultiplied RGBA (measured: a 50 % #3366cc
// rect gives [26,51,102,128]); an ImageData wants straight alpha. The worker converts, so the frame's thread does no per-pixel work.

/** Premultiplied RGBA to straight RGBA, in place. a = 0 gives 0,0,0; a = 255 is unchanged; else c = min(255, round(c * 255 / a)). */
export function unpremultiply(rgba: Uint8ClampedArray): void {
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a === 255) continue;
    if (a === 0) {
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
      continue;
    }
    for (let k = 0; k < 3; k++) rgba[i + k] = Math.min(255, Math.round((rgba[i + k]! * 255) / a));
  }
}
