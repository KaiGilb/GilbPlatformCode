// What a raster picture inside an SVG costs the drawing library to decode, read from ITS WHOLE BYTES. Pure.
// resvg (the only drawing library) tells a picture by its first bytes: PNG, JPEG, GIF, WebP (measured, resvg 2.6.2: not BMP, not AVIF).
// The rule is "find the size or refuse": bytes that start like one of those four and whose size cannot be read are "unreadable", never left to the library.
// The size is the LARGEST of the picture's own header and everything after it that the decoder allocates for (every JPEG segment up to the first frame header,
// every GIF image descriptor, every WebP chunk and animation frame), and the number of frames is counted (an animation costs its pixels once per frame).
import { jpegLargestFrame, readImageSize } from "./imageSize";

export type Raster = { pixels: number; frames: number };

const at = (b: Uint8Array, i: number, s: string): boolean => {
  if (i + s.length > b.length) return false;
  for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false;
  return true;
};

/** True when the bytes begin the way resvg tells a PNG, a JPEG, a GIF or a WebP. */
export function isRasterMagic(b: Uint8Array): boolean {
  if (b.length >= 4 && b[0] === 0x89 && at(b, 1, "PNG")) return true;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  if (at(b, 0, "GIF8")) return true;
  return b.length >= 12 && at(b, 0, "RIFF") && at(b, 8, "WEBP");
}

const u32 = (b: Uint8Array, i: number): number => (((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0);
const u16le = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8);
const u24le = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);

/**
 * PNG: the header's size; every `acTL` chunk (anywhere: the whole bytes are read) says how many frames an animated PNG has, every `fcTL` chunk is a frame with a size of its own.
 * The pixels are the largest of the header and every frame control; the frames are the larger of the `acTL` count and the number of `fcTL` chunks.
 */
function png(b: Uint8Array): Raster | null {
  const s = readImageSize(b);
  if (!s) return null;
  let frames = 1, fcTL = 0, pixels = s.width * s.height;
  for (let i = 8; i + 12 <= b.length; ) {
    const len = u32(b, i);
    if (at(b, i + 4, "acTL") && i + 16 <= b.length) frames = Math.max(frames, u32(b, i + 8));
    else if (at(b, i + 4, "fcTL") && i + 20 <= b.length) {
      fcTL++;
      pixels = Math.max(pixels, u32(b, i + 12) * u32(b, i + 16));
    }
    i += 12 + len;
  }
  return { pixels, frames: Math.max(frames, fcTL) };
}

/** Skips a run of GIF sub-blocks (each a length byte and that many bytes, ended by a zero length). */
function skipBlocks(b: Uint8Array, from: number): number {
  let i = from;
  while (i < b.length && b[i] !== 0) i += b[i]! + 1;
  return i + 1;
}

/** GIF: the logical screen, and every image descriptor (its own size and a count of frames). */
function gif(b: Uint8Array): Raster | null {
  if (b.length < 13) return null;
  let pixels = u16le(b, 6) * u16le(b, 8);
  let frames = 0;
  let i = 13 + (b[10]! & 0x80 ? 3 << ((b[10]! & 7) + 1) : 0);
  while (i < b.length && b[i] !== 0x3b) {
    if (b[i] === 0x21) i = skipBlocks(b, i + 2);
    else if (b[i] === 0x2c && i + 10 <= b.length) {
      frames++;
      pixels = Math.max(pixels, u16le(b, i + 5) * u16le(b, i + 7));
      const flags = b[i + 9]!;
      i = skipBlocks(b, i + 10 + (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0) + 1);
    } else break;
  }
  return pixels > 0 ? { pixels, frames: Math.max(1, frames) } : null;
}

/** WebP: every chunk is walked: the canvas (VP8X), each lossy or lossless image (VP8, VP8L) and each animation frame (ANMF, whose own chunks are walked too). */
function webp(b: Uint8Array): Raster | null {
  let pixels = 0;
  let frames = 0;
  const see = (w: number, h: number) => {
    pixels = Math.max(pixels, w * h);
  };
  for (let i = 12; i + 8 <= b.length; ) {
    const size = (b[i + 4]! | (b[i + 5]! << 8) | (b[i + 6]! << 16) | (b[i + 7]! << 24)) >>> 0;
    const body = i + 8;
    if (at(b, i, "VP8X") && body + 10 <= b.length) see(1 + u24le(b, body + 4), 1 + u24le(b, body + 7));
    else if (at(b, i, "VP8L") && body + 5 <= b.length && b[body] === 0x2f) {
      const [b1, b2, b3, b4] = [b[body + 1]!, b[body + 2]!, b[body + 3]!, b[body + 4]!];
      see(1 + (b1 | ((b2 & 0x3f) << 8)), 1 + ((b2 >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10)));
    } else if (at(b, i, "VP8 ") && body + 10 <= b.length && b[body + 3] === 0x9d) see(u16le(b, body + 6) & 0x3fff, u16le(b, body + 8) & 0x3fff);
    else if (at(b, i, "ANMF") && body + 16 <= b.length) {
      frames++;
      see(1 + u24le(b, body + 6), 1 + u24le(b, body + 9));
      i = body + 16;
      continue;
    }
    i = body + size + (size & 1);
  }
  return pixels > 0 ? { pixels, frames: Math.max(1, frames) } : null;
}

/** The size and frame count of a picture; null when the bytes are not one of the four kinds; "unreadable" when they begin like one and no size can be read. */
export function scanRaster(b: Uint8Array): Raster | "unreadable" | null {
  if (!isRasterMagic(b)) return null;
  let r: Raster | null = null;
  try {
    if (b[0] === 0x89) r = png(b);
    else if (b[0] === 0xff) {
      // A JPEG's pixels are the larger of the size resvg's decoder reads and the largest plausible frame header anywhere (a later bigger one costs us only a refusal).
      const s = readImageSize(b);
      const big = s ? jpegLargestFrame(b) : null;
      r = s ? { pixels: Math.max(s.width * s.height, big ? big.width * big.height : 0), frames: 1 } : null;
    } else if (b[0] === 0x47) r = gif(b);
    else r = webp(b);
  } catch {
    r = null;
  }
  return r ?? "unreadable";
}
