// What an SVG file may ask of the drawing library, checked on the BYTES before the library sees them (the SVG worker runs this first).
// Pure (no drawing library in it). It returns the bytes to draw, or "too-big" / "unreadable".
//  1. gzip is opened here, chunk by chunk, and stopped as soon as it passes SVG_MAX_BYTES (a 5 MiB file can mean 600 MB);
//  2. XML entities are counted (svg-xml-kit's svgEntities): what they expand to must stay under 8 MiB; parameter and external entities are refused;
//  3. every `data:` address inside, whatever its MIME type, in text where character references and entities are turned into characters (measured: the library
//     draws `data&#58;image/png`); a text that holds more `data:` after that than before is refused ("unreadable"). Each is told by its BYTES: a picture
//     (png, jpeg, gif, webp) has its size read from its WHOLE bytes (picture-bound's rasterScan; the payload is decoded the loosest way the library reads it, percent-escapes
//     and white space and all): one over 50 million pixels, or all over 100 million, or over 1,000 frames, or frames times pixels over 100 million, is refused (the bound is halved from 100 million; a real picture costs about 7 bytes a pixel in the library, measured);
//     bytes that start like a picture and whose size cannot be read are "unreadable" (find the size or refuse, never "left to the library");
//  4. every SVG inside (gzip, or text that starts with `<`) is run through 1 to 4 again, at most MAX_NESTING levels deep, and its decoded bytes count toward the same SVG_MAX_BYTES.
import { countDataUrls, dataUrlsIn, decodeUrl, HEAD_CHARS, looksLikeSvg, modesOf, unescapeXml, dropUrlWhitespace, type DataUrl, type Mode } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { checkEntities } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { readImageSize } from "@kaigilb/gilbplatformcode-picture-bound";
import { isRasterMagic, scanRaster, type Raster } from "@kaigilb/gilbplatformcode-picture-bound";
import { SVG_MAX_BYTES } from "@kaigilb/gilbplatformcode-svg-xml-kit";

export type Bounded = Uint8Array | "too-big" | "unreadable";

/** An SVG inside an SVG may go this deep. */
export const MAX_NESTING = 4;
/** One raster picture inside an SVG may have this many pixels (halved from 100 million; a real 100 MP picture cost +0.67 GB in the library, two of 99 MP +1.4 GB in a browser).
 * A picture opened on its own has its own bound, in picture-bound (`plainImageRefusal`). */
export const MAX_SVG_PICTURE_PIXELS = 50_000_000;
/** All the raster pictures inside one SVG (nested ones too) may have this many pixels together; frames times pixels may not pass it either. */
export const MAX_ALL_PICTURE_PIXELS = 100_000_000;

type Budget = { bytes: number; pixels: number; chars: number };

const isGzip = (b: Uint8Array): boolean => b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b;

/** The gzip is fed in pieces this long: a piece opens to at most about 1,000 times its length, so memory never runs far past the limit
 * (measured: WebKit's DecompressionStream opens a whole 600 MB at once when it is given the whole file, whatever the reader does). */
const FEED_BYTES = 4096;

/** Opens gzip bytes, feeding the stream piece by piece and reading as it comes; the budget's bytes are what it may produce. */
async function gunzip(bytes: Uint8Array, budget: Budget): Promise<Uint8Array | "too-big" | "unreadable"> {
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let over = false;
  const readAll = async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      total += value.length;
      if (total > budget.bytes) {
        over = true;
        void reader.cancel().catch(() => undefined);
        return;
      }
      chunks.push(value);
    }
  };
  const feedAll = async () => {
    for (let at = 0; at < bytes.length && !over; at += FEED_BYTES) await writer.write(bytes.subarray(at, at + FEED_BYTES) as BufferSource);
    if (!over) await writer.close();
  };
  try {
    await Promise.all([readAll(), feedAll()]);
  } catch {
    // Cancelling the reader makes a write that is waiting fail: that is the limit, not a damaged file.
    if (!over) return "unreadable";
  }
  if (over) {
    await writer.abort().catch(() => undefined);
    return "too-big";
  }
  budget.bytes -= total;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** What reading the addresses may cost in all, in characters: the start of each, and the whole of each picture and SVG (a flood of overlapping addresses must not make the work grow by its square). */
const MAX_CHARS_ALL = 64 * 1024 * 1024;
/** A picture with more frames than this is refused (a GIF, an animated WebP or PNG). */
export const MAX_FRAMES = 1000;

type Found = { url: DataUrl; mode: Mode; raster: Raster | null; svg: boolean };

/** What an address's first bytes say it is. A head that holds almost nothing (white space and escapes in front of the bytes) is read further, the way the library reads it. */
function headOfUrl(url: DataUrl, mode: Mode, budget: Budget): Uint8Array | null {
  let head = decodeUrl(url, mode, HEAD_CHARS);
  if (head && head.length < 16 && url.payload.length > HEAD_CHARS) {
    budget.chars += url.payload.length;
    head = decodeUrl(url, mode);
  }
  return head;
}

/** A picture's size from the first bytes only (BMP and AVIF, which resvg does not draw, and any header short enough to be read whole). */
function sizeOfHead(head: Uint8Array): { width: number; height: number } | null {
  try {
    return readImageSize(head);
  } catch {
    return null;
  }
}

type Look = Found | "too-big" | "unreadable" | null;

/** A picture that begins like one of the four the library draws: the whole payload is read, and a size that cannot be read is refused, never left to the library. */
function wholePicture(url: DataUrl, mode: Mode, budget: Budget): Look {
  budget.chars += url.payload.length;
  if (budget.chars > MAX_CHARS_ALL) return "too-big";
  const whole = decodeUrl(url, mode);
  const r = whole ? scanRaster(whole) : null;
  return !r || r === "unreadable" ? "unreadable" : { url, mode, raster: r, svg: false };
}

/** What one reading of one address is. */
function lookAt(url: DataUrl, mode: Mode, budget: Budget): Look {
  const head = headOfUrl(url, mode, budget);
  if (budget.chars > MAX_CHARS_ALL) return "too-big";
  if (!head || head.length === 0) return null;
  if (isRasterMagic(head)) return wholePicture(url, mode, budget);
  const size = sizeOfHead(head);
  if (size) return { url, mode, raster: { pixels: size.width * size.height, frames: 1 }, svg: false };
  return looksLikeSvg(head) ? { url, mode, raster: null, svg: true } : null;
}

/** Every `data:` address of the text (whatever its MIME type) read every way the library may read it, each told by its BYTES: a picture (whole bytes read, size or refusal), an SVG, or neither. */
function classify(text: string, budget: Budget): Found[] | "too-big" | "unreadable" {
  const scan = dataUrlsIn(text);
  if (scan.hostile) return "unreadable";
  const out: Found[] = [];
  for (const url of scan.urls) {
    budget.chars += Math.min(url.payload.length, HEAD_CHARS);
    for (const mode of modesOf(url)) {
      const look = lookAt(url, mode, budget);
      if (typeof look === "string") return look;
      if (look) out.push(look);
    }
  }
  return out;
}

/** The pictures' sizes. "too-big" when one is over the limit, has too many frames, or all together are over. */
function checkPictures(found: Found[], budget: Budget): "too-big" | null {
  for (const { raster } of found) {
    if (!raster) continue;
    budget.pixels += raster.pixels;
    if (raster.pixels > MAX_SVG_PICTURE_PIXELS || budget.pixels > MAX_ALL_PICTURE_PIXELS) return "too-big";
    if (raster.frames > MAX_FRAMES || raster.frames * raster.pixels > MAX_ALL_PICTURE_PIXELS) return "too-big";
  }
  return null;
}

/** Every SVG inside the text, decoded and checked (and so, its own gzip, entities and pictures). */
async function checkNested(found: Found[], budget: Budget, depth: number): Promise<"too-big" | "unreadable" | null> {
  for (const { url: u, mode, svg } of found) {
    if (!svg) continue;
    if (depth + 1 > MAX_NESTING) return "unreadable";
    if (mode === "base64" && (u.payload.length * 3) / 4 > budget.bytes + 8) return "too-big";
    const inner = decodeUrl(u, mode);
    if (!inner) return "unreadable";
    if (inner.length > budget.bytes) return "too-big";
    budget.bytes -= inner.length;
    const r = await bound(inner, budget, depth + 1);
    if (typeof r === "string") return r;
  }
  return null;
}

async function bound(bytes: Uint8Array, budget: Budget, depth: number): Promise<Bounded> {
  let b = bytes;
  if (isGzip(b)) {
    const opened = await gunzip(b, budget);
    if (typeof opened === "string") return opened;
    // Gzip inside gzip is not an SVG, and the library would open it again.
    if (isGzip(opened)) return "unreadable";
    b = opened;
  } else if (b.length > SVG_MAX_BYTES) return "too-big";
  const entities = checkEntities(new TextDecoder("utf-8").decode(b));
  if (entities.error) return entities.error;
  // No real tool writes a character reference inside `data:`; where the text holds more `data:` once they are turned into characters, it is hiding one.
  // Both texts have every tab, line feed and carriage return removed first, as resvg's address parser does (`da&#10;ta:` is `data:`); a word split by a literal line break in ordinary text then counts the same in both.
  const text = dropUrlWhitespace(unescapeXml(entities.text));
  if (countDataUrls(text) > countDataUrls(dropUrlWhitespace(entities.text))) return "unreadable";
  const found = classify(text, budget);
  if (typeof found === "string") return found;
  return checkPictures(found, budget) ?? (await checkNested(found, budget, depth)) ?? b;
}

/** The bytes to draw (a gzip opened), or why not. */
export async function boundSvg(bytes: Uint8Array): Promise<Bounded> {
  try {
    return await bound(bytes, { bytes: SVG_MAX_BYTES, pixels: 0, chars: 0 }, 0);
  } catch {
    return "unreadable";
  }
}
