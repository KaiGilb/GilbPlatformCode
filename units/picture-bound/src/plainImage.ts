// The decision, for a picture opened on its own, before the browser is asked to decode a picture opened on its own. It FAILS CLOSED, for every kind. Pure.
// The picture goes to the browser only when ALL hold: its bytes are of a kind we size (PNG, APNG, GIF, JPEG, WebP, AVIF, HEIC/HEIF, BMP, ICO, CUR), its size is read, and it is within the bounds below.
// Anything else is "unreadable": unknown bytes, TIFF, JPEG XL and the rest. HEIC/HEIF is sized (iPhones save HEIC) and goes to the browser; only Safari decodes it, and where the browser cannot, the decode fails and the viewer shows its "can't show" line with Download. Measured: Safari decodes TIFF and HEIC, and Chromium, Firefox and Safari all decode JPEG XL.
// Pass the WHOLE file's bytes (a later frame header, a later image descriptor or a later chunk counts; the plain file limit, 50 MiB, already caps them).
import { heifBitDepth, heifLargest, jpegFrames, jpegLargestFrame, sniff } from "./imageSize";
import { scanRaster } from "./rasterScan";

export type PlainRefusal = "too-big" | "unreadable";

/** An animation with more frames than this is refused. */
export const PLAIN_MAX_FRAMES = 1000;
/** Frames times the pixels of the largest frame may not pass this. */
export const PLAIN_MAX_FRAME_PIXELS = 1_000_000_000;
/**
 * An animation (more than one frame) may not have a frame over this many pixels. Measured (an animated GIF as an <img>, peak over base, Chromium / Firefox / WebKit):
 * 1,000 frames of 1 MP +598 / +168 / +200 MB; 100 frames of 10 MP +596 / +421 / +69 MB; but 10 frames of 100 MP +1,325 / +4,227 MB (Firefox keeps every big frame, about 4 bytes a pixel).
 * So the sum bound alone is not enough: with frames of at most 10 MP and at most 1,000 MP together the worst measured peak is +598 MB, under the +1.2 GB allowed.
 */
export const PLAIN_MAX_ANIMATED_FRAME_PIXELS = 10_000_000;

/**
 * The bound is on WEIGHTED pixels: pixels times 1 (8 bits per channel or fewer) or 2 (more than 8: PNG, JPEG, HEIC/AVIF or BMP read from their own headers; GIF and WebP are 8-bit).
 * Browsers spend 14 to 47 bytes a pixel decoding a still, so a pixel bound alone let 100 MP files cost +1.4 to +4.7 GB. The figure is tuned to the peaks measured at the edge in three browsers.
 * 50 MP measured +1,292 MB in WebKit, 8 MB under the +1.3 GB bar and inside the run-to-run spread, so the bound was taken to 49 MP. An iPhone 48.8 MP 8-bit photo (8064 x 6048 = 48,771,072) is under it.
 */
export const PLAIN_MAX_WEIGHTED = 49_000_000;
/** The weight of one pixel at this many bits per channel. */
export const depthWeight = (bits: number): number => (bits > 8 ? 2 : 1);

/** The DIB header sizes a bitmap decoder knows (core 12, OS/2 v1 16, OS/2 v2 64, info 40, v2 52, v3 56, v4 108, v5 124). Any other is not read, so refused. */
const DIB_SIZES = new Set([12, 16, 40, 52, 56, 64, 108, 124]);

export function plainImageRefusal(bytes: Uint8Array): PlainRefusal | null {
  const hit = sniff(bytes);
  if (!hit) return "unreadable";
  let pixels: number;
  let weight = 1;
  if (hit.format === "png" || hit.format === "gif" || hit.format === "webp") {
    const r = scanRaster(bytes);
    if (!r || r === "unreadable") return "unreadable";
    if (r.frames > PLAIN_MAX_FRAMES || r.frames * r.pixels > PLAIN_MAX_FRAME_PIXELS || (r.frames > 1 && r.pixels > PLAIN_MAX_ANIMATED_FRAME_PIXELS)) return "too-big";
    pixels = r.pixels;
    if (hit.format === "png") weight = depthWeight(hit.r.bytes[24]!); // IHDR bit depth (the scan above accepted the signature and IHDR)
  } else if (hit.format === "jpeg") {
    // The size the walker reads, and the largest plausible frame header anywhere: the browsers' decoders read shapes the walker does not.
    const largest = jpegLargestFrame(bytes);
    if (!hit.size || !largest) return "unreadable";
    pixels = Math.max(hit.size.width * hit.size.height, largest.width * largest.height);
    // The weighted size of the heaviest plausible frame header (a 12-bit frame counts twice).
    let heaviest = 0;
    for (const f of jpegFrames(bytes)) heaviest = Math.max(heaviest, f.width * f.height * depthWeight(f.precision));
    weight = Math.max(1, heaviest / pixels);
  } else if (hit.format === "heif") {
    // AVIF, and the iPhone's HEIC: the largest `ispe` anywhere (a grid has the tiles' and the whole picture's); a file with no HEIF brand is "unreadable".
    const largest = heifLargest(bytes);
    if (!largest) return "unreadable";
    pixels = largest.width * largest.height;
    weight = depthWeight(heifBitDepth(bytes));
  } else {
    if (!hit.size) return "unreadable";
    if (hit.format === "bmp" && (hit.r.n < 30 || !DIB_SIZES.has(hit.r.dv.getUint32(14, true)))) return "unreadable";
    pixels = hit.size.width * hit.size.height;
    if (hit.format === "bmp") {
      // Bits per pixel: the core header keeps it at 24, every other at 28. Over 32 (64-bit pixels) is more than 8 bits a channel.
      const bpp = hit.r.dv.getUint16(hit.r.dv.getUint32(14, true) === 12 ? 24 : 28, true);
      weight = depthWeight(bpp > 32 ? 16 : 8);
    }
  }
  return pixels * weight > PLAIN_MAX_WEIGHTED ? "too-big" : null;
}
