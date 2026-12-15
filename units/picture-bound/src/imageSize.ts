/**
 * A picture's size in pixels from its own header, read before the browser is asked to decode it (a small file can claim billions of pixels).
 * PNG, GIF, JPEG, WebP (lossy, lossless, extended), BMP, ICO and CUR (the largest entry) and AVIF (the first `ispe` box). Null when the header is short, damaged or of another kind (an SVG has none).
 */
export type ImageSize = { width: number; height: number };

/** Over this many pixels a picture is not decoded in the app's page. */
export const MAX_PICTURE_PIXELS = 100_000_000;

type Reader = { bytes: Uint8Array; dv: DataView; n: number; ascii: (at: number, s: string) => boolean };

const sizeOk = (w: number, h: number): ImageSize | null => (w > 0 && h > 0 ? { width: w, height: h } : null);

/** PNG: signature, then IHDR with the width and height as big-endian 32-bit numbers. */
function pngSize({ dv }: Reader): ImageSize | null {
  return sizeOk(dv.getUint32(16), dv.getUint32(20));
}

/** GIF: the logical screen, little-endian 16-bit. */
function gifSize({ dv }: Reader): ImageSize | null {
  return sizeOk(dv.getUint16(6, true), dv.getUint16(8, true));
}

/** BMP: BITMAPINFOHEADER (or the older core header) after the 14-byte file header. */
function bmpSize({ dv }: Reader): ImageSize | null {
  if (dv.getUint32(14, true) === 12) return sizeOk(dv.getUint16(18, true), dv.getUint16(20, true));
  return sizeOk(Math.abs(dv.getInt32(18, true)), Math.abs(dv.getInt32(22, true)));
}

/** True for a JPEG marker that has no length (and so is stepped over by two bytes). */
const lengthless = (m: number): boolean => m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7);
/** True for a start-of-frame marker (the ones that carry the size). */
const startOfFrame = (m: number): boolean => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

/**
 * JPEG: walk the segments to the first start-of-frame, finding each marker the way the decoder inside resvg-wasm 2.6.2 does (jpeg-decoder 0.3.1, `read_marker`):
 * bytes that are not 0xFF are skipped one at a time, a run of 0xFF is fill, and `FF 00` is stuffing, NOT a marker: scanning goes on (reading it as a marker with
 * the next two bytes as its length let a file jump over the real frame header to a fake small one). The first frame header wins (a second one is an error there).
 * Source: image-rs/jpeg-decoder v0.3.1 (commit c1a1fe04) src/decoder.rs lines 766-792; resvg-js v2.6.2 reaches it through zimond/resvg 3495d870 (crates/resvg/src/image.rs `decode_jpeg`).
 */
function jpegSize({ bytes, dv, n }: Reader): ImageSize | null {
  let i = 2;
  while (i + 9 < n) {
    const m = bytes[i + 1]!;
    if (bytes[i] !== 0xff || m === 0xff || m === 0x00) i++;
    else if (lengthless(m)) i += 2;
    else if (m === 0xd9 || m === 0xda) return null;
    else if (startOfFrame(m)) return sizeOk(dv.getUint16(i + 7), dv.getUint16(i + 5));
    else if (dv.getUint16(i + 2) < 2) return null;
    else i += 2 + dv.getUint16(i + 2);
  }
  return null;
}

/**
 * JPEG, decoder-agnostic: the largest size among EVERY plausible frame header anywhere in the bytes, whichever decoder would read it.
 * `jpegSize` follows resvg's decoder; the browsers' decoders (libjpeg-turbo, WebKit's) accept shapes it rejects (a zero-length segment, a jump by a bad length),
 * and then read a frame header it never reached. No decoder can draw without a valid frame header, so every `FF Cn` (C0 to CF but C4, C8, CC) that is a PLAUSIBLE one counts:
 * its length is 8 + 3 x components, precision is 8, 12 or 16, components is 1, 3 or 4, and width and height are above 0.
 * It scans the whole of `bytes` (a real `FF` inside entropy data is always stuffed as `FF 00`, so a frame header is never found there). Null when there is none.
 */
export function jpegLargestFrame(bytes: Uint8Array): ImageSize | null {
  let best: ImageSize | null = null;
  for (const f of jpegFrames(bytes)) if (!best || f.width * f.height > best.width * best.height) best = { width: f.width, height: f.height };
  return best;
}

/** Every plausible JPEG frame header (see jpegLargestFrame) with its sample precision (the bit depth is read from the same headers the size is). */
export function* jpegFrames(bytes: Uint8Array): Generator<ImageSize & { precision: number }> {
  const n = bytes.length;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, n);
  for (let i = bytes.indexOf(0xff); i >= 0 && i + 10 <= n; i = bytes.indexOf(0xff, i + 1)) {
    if (!startOfFrame(bytes[i + 1]!)) continue;
    const comps = bytes[i + 9]!;
    if (comps !== 1 && comps !== 3 && comps !== 4) continue;
    const precision = bytes[i + 4]!;
    if (precision !== 8 && precision !== 12 && precision !== 16) continue;
    if (dv.getUint16(i + 2) !== 8 + 3 * comps) continue;
    const w = dv.getUint16(i + 7), h = dv.getUint16(i + 5);
    if (w > 0 && h > 0) yield { width: w, height: h, precision };
  }
}

/** WebP: RIFF container, first chunk says which kind (extended, lossless, lossy). */
function webpSize({ bytes, dv, ascii }: Reader): ImageSize | null {
  if (ascii(12, "VP8X")) return sizeOk(1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)), 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)));
  if (ascii(12, "VP8L") && bytes[20] === 0x2f) {
    const b1 = bytes[21]!, b2 = bytes[22]!, b3 = bytes[23]!, b4 = bytes[24]!;
    return sizeOk(1 + (b1 | ((b2 & 0x3f) << 8)), 1 + ((b2 >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10)));
  }
  if (ascii(12, "VP8 ") && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) return sizeOk(dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff);
  return null;
}

/** AVIF and HEIF/HEIC (a quick first read: the plain-picture check uses heifLargest): "ftyp", then the first "ispe" box (version and flags, width, height; big-endian). */
function avifSize({ dv, n, ascii }: Reader): ImageSize | null {
  const end = Math.min(n - 12, 4096);
  for (let i = 8; i < end; i++) if (ascii(i, "ispe")) return sizeOk(dv.getUint32(i + 8), dv.getUint32(i + 12));
  return null;
}

/**
 * ICO and CUR: a 6-byte header (0, type 1 or 2, count) and a 16-byte entry per picture. The size is the LARGEST of every entry's own width and height
 * (a byte, 0 means 256) and the size of the picture inside it (a PNG's IHDR, or a bitmap header whose height counts the mask too), because a decoder reads the inner one.
 * Null when there is no entry or an entry's data does not fit in the bytes.
 */
function icoSize({ bytes, dv, n }: Reader): ImageSize | null {
  const count = dv.getUint16(4, true);
  if (count < 1 || 6 + 16 * count > n) return null;
  let best: ImageSize | null = null;
  for (let k = 0; k < count; k++) {
    const e = 6 + 16 * k;
    let w = bytes[e]! || 256, h = bytes[e + 1]! || 256;
    const len = dv.getUint32(e + 8, true), at = dv.getUint32(e + 12, true);
    if (len < 8 || at + len > n || at < 6 + 16 * count) return null;
    if (len >= 24 && bytes[at] === 0x89 && bytes[at + 1] === 0x50 && bytes[at + 2] === 0x4e && bytes[at + 3] === 0x47) {
      w = Math.max(w, dv.getUint32(at + 16)); h = Math.max(h, dv.getUint32(at + 20));
    } else if (len >= 16 && dv.getUint32(at, true) >= 12) {
      const small = dv.getUint32(at, true) === 12;
      w = Math.max(w, small ? dv.getUint16(at + 4, true) : Math.abs(dv.getInt32(at + 4, true)));
      h = Math.max(h, small ? dv.getUint16(at + 6, true) : Math.abs(dv.getInt32(at + 8, true)));
    } else return null;
    if (!best || w * h > best.width * best.height) best = { width: w, height: h };
  }
  return best;
}

/** The brands of an HEIF-family file's `ftyp` box we size: AVIF (avif, avis) and the iPhone's HEIC and its kin (heic, heix, hevc, heim, heis), and the generic HEIF ones (mif1, msf1). */
const HEIF_BRANDS = ["avif", "avis", "heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"];

/**
 * AVIF and HEIC/HEIF, decoder-agnostic: the largest `ispe` box (its size field is 20, version and flags 0) anywhere in the bytes, not only the first one in the first 4 KiB.
 * A grid (the iPhone's tiled photo) has one `ispe` for its tiles and one for the whole picture; the largest is read. Null when the "ftyp" box (its major brand or one of its compatible brands)
 * lists none of HEIF_BRANDS, or when there is no `ispe`.
 */
export function heifLargest(bytes: Uint8Array): ImageSize | null {
  const n = bytes.length;
  if (n < 24) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, n);
  const tag = (at: number, s: string) => at + 4 <= n && bytes[at] === s.charCodeAt(0) && bytes[at + 1] === s.charCodeAt(1) && bytes[at + 2] === s.charCodeAt(2) && bytes[at + 3] === s.charCodeAt(3);
  if (!tag(4, "ftyp")) return null;
  const boxEnd = Math.min(n, dv.getUint32(0));
  const listed = (at: number) => HEIF_BRANDS.some((b) => tag(at, b));
  let brand = listed(8);
  for (let at = 16; !brand && at + 4 <= boxEnd; at += 4) brand = listed(at);
  if (!brand) return null;
  let best: ImageSize | null = null;
  for (let i = bytes.indexOf(0x69, 4); i >= 0 && i + 16 <= n; i = bytes.indexOf(0x69, i + 1)) {
    if (!tag(i, "ispe") || dv.getUint32(i - 4) !== 20 || dv.getUint32(i + 4) !== 0) continue;
    const w = dv.getUint32(i + 8), h = dv.getUint32(i + 12);
    if (w > 0 && h > 0 && (!best || w * h > best.width * best.height)) best = { width: w, height: h };
  }
  return best;
}

/**
 * The largest bits-per-channel any `pixi` box (pixel information: size 12 + channels, version and flags 0, a channel count, then one depth byte per channel) of an HEIF-family file gives.
 * 8 when there is none (a file with no `pixi` is decoded as 8-bit). Call it on bytes `heifLargest` has accepted.
 */
export function heifBitDepth(bytes: Uint8Array): number {
  const n = bytes.length;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, n);
  let best = 8;
  for (let i = bytes.indexOf(0x70, 4); i >= 0 && i + 9 <= n; i = bytes.indexOf(0x70, i + 1)) {
    if (bytes[i + 1] !== 0x69 || bytes[i + 2] !== 0x78 || bytes[i + 3] !== 0x69) continue; // "pixi"
    const channels = bytes[i + 8]!;
    if (dv.getUint32(i - 4) !== 13 + channels || dv.getUint32(i + 4) !== 0 || i + 9 + channels > n) continue;
    for (let c = 0; c < channels; c++) best = Math.max(best, bytes[i + 9 + c]!);
  }
  return best;
}

/** Each format is tried by its own signature; the first whose signature fits answers (null from it is an answer: damaged). */
const SIGNED: [string, (r: Reader) => boolean, (r: Reader) => ImageSize | null][] = [
  ["png", ({ bytes, n, ascii }) => n >= 24 && bytes[0] === 0x89 && ascii(1, "PNG") && ascii(12, "IHDR"), pngSize],
  ["gif", ({ n, ascii }) => n >= 10 && (ascii(0, "GIF87a") || ascii(0, "GIF89a")), gifSize],
  ["bmp", ({ n, ascii }) => n >= 26 && ascii(0, "BM"), bmpSize],
  ["jpeg", ({ bytes, n }) => n >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8, jpegSize],
  ["webp", ({ n, ascii }) => n >= 30 && ascii(0, "RIFF") && ascii(8, "WEBP"), webpSize],
  ["heif", ({ n, ascii }) => n >= 12 && ascii(4, "ftyp"), avifSize],
  ["ico", ({ bytes, n }) => n >= 22 && bytes[0] === 0 && bytes[1] === 0 && (bytes[2] === 1 || bytes[2] === 2) && bytes[3] === 0 && bytes[5] === 0, icoSize],
];

export function sniff(bytes: Uint8Array): { format: string; size: ImageSize | null; r: Reader } | null {
  const n = bytes.length;
  const ascii = (at: number, s: string) => {
    if (at + s.length > n) return false;
    for (let i = 0; i < s.length; i++) if (bytes[at + i] !== s.charCodeAt(i)) return false;
    return true;
  };
  const r: Reader = { bytes, dv: new DataView(bytes.buffer, bytes.byteOffset, n), n, ascii };
  for (const [format, fits, read] of SIGNED) if (fits(r)) return { format, size: read(r), r };
  return null;
}

export function readImageSize(bytes: Uint8Array): ImageSize | null {
  return sniff(bytes)?.size ?? null;
}

/** True when the header says the picture has more pixels than we decode in the page. */
export function tooManyPixels(bytes: Uint8Array): boolean {
  const s = readImageSize(bytes);
  return !!s && s.width * s.height > MAX_PICTURE_PIXELS;
}
