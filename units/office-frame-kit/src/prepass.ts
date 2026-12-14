// The picture pre-pass for Office files. silurus draws a picture only when a browser (or silurus itself) can decode it; a picture it cannot
// decode would leave a blank page. So, before the file reaches silurus, each file under `<root>/media/` whose first bytes are not a known picture
// format is replaced, under the same name, by a small valid gray PNG: the person sees a gray box where the picture was. The rest of the file is untouched.
// Only the first 64 bytes of each picture are read for this (streaming); the archive is read whole and written again only when something needs replacing,
// and never when its declared size is large (silurus has its own limits for that, and rewriting a huge archive here would only add to the load).
import { Unzip, UnzipInflate, UnzipPassThrough, unzipSync, zipSync } from "fflate";

const GRAY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAMAAADXqc3KAAAAA1BMVEXQ0NAtGB8hAAAAD0lEQVQoz2NgGAWjgPoAAAJYAAF1NoZ3AAAAAElFTkSuQmCC";
/** The folders that hold the file's pictures: word/media, xl/media, ppt/media. */
const MEDIA_FOLDERS = ["word/media/", "xl/media/", "ppt/media/"];
/** More pictures than this are not looked at (the rest stay as they are). */
export const MAX_PICTURES_SNIFFED = 5000;
/** An archive that declares more than this is not rewritten. */
/** The compressed bytes given to the reader at a time (a slice inflates to at most about a thousand times its size). */
const SLICE = 4096;
export const MAX_REWRITE_BYTES = 256 * 1024 * 1024;

/** An archive that declares more than this once unzipped is not opened (the declared sizes are read from the entries; no real document comes near it). */
export const MAX_UNZIPPED_BYTES = 400 * 1024 * 1024;

export type PrepassReport = { data: ArrayBuffer; replaced: string[]; skipped: string | null; tooBig?: true };

const grayPng = (): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(GRAY_PNG_B64), (c) => c.charCodeAt(0));

const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
/** A picture format by the bytes at fixed places in its first bytes (and the least length that holds them all). */
const SIGNATURES: { min: number; parts: [number, number[]][] }[] = [
  { min: 8, parts: [[0, [0x89, ...ascii("PNG")]]] },
  { min: 3, parts: [[0, [0xff, 0xd8, 0xff]]] },
  { min: 4, parts: [[0, ascii("GIF8")]] },
  { min: 12, parts: [[0, ascii("RIFF")], [8, ascii("WEBP")]] },
  { min: 2, parts: [[0, [0x42, 0x4d]]] },
  { min: 44, parts: [[0, [1, 0, 0, 0]], [40, ascii(" EMF")]] },
  { min: 4, parts: [[0, [0xd7, 0xcd, 0xc6, 0x9a]]] },
  { min: 6, parts: [[0, [1, 0, 9, 0]]] },
  { min: 6, parts: [[0, [2, 0, 9, 0]]] },
];

const matches = (h: Uint8Array, sig: (typeof SIGNATURES)[number]): boolean =>
  h.length >= sig.min && sig.parts.every(([pos, bytes]) => bytes.every((v, i) => h[pos + i] === v));

const isSvg = (h: Uint8Array): boolean => {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(h);
  return /^\s*(<\?xml[\s\S]*)?<svg[\s>]/i.test(text) || (/^\s*<\?xml/i.test(text) && /<svg[\s>]/i.test(text));
};

/** True when the first bytes look like a format a browser decodes, or one silurus draws itself (SVG, EMF, WMF). */
export function decodable(h: Uint8Array): boolean {
  return SIGNATURES.some((sig) => matches(h, sig)) || isSvg(h);
}

/** Where the end-of-central-directory record sits, or -1. */
function findEocd(b: Uint8Array, dv: DataView): number {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

/** The entry count and the central directory's place; the Zip64 end record (its locator sits right before the end record) wins when the plain ones are full. */
function directoryAt(b: Uint8Array, dv: DataView, eocd: number): { count: number; at: number } {
  let count = dv.getUint16(eocd + 10, true);
  let at = dv.getUint32(eocd + 16, true);
  if ((count === 0xffff || at === 0xffffffff) && eocd >= 20 && dv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z64 = Number(dv.getBigUint64(eocd - 20 + 8, true));
    if (z64 + 56 <= b.length && dv.getUint32(z64, true) === 0x06064b50) {
      count = Number(dv.getBigUint64(z64 + 32, true));
      at = Number(dv.getBigUint64(z64 + 48, true));
    }
  }
  return { count, at };
}

/** The Zip64 size in an entry's extra field, or the plain one when there is none. */
function zip64Size(dv: DataView, from: number, end: number, plain: number): number {
  for (let x = from; x + 4 <= end; ) {
    const len = dv.getUint16(x + 2, true);
    if (dv.getUint16(x, true) === 0x0001 && len >= 8) return Number(dv.getBigUint64(x + 4, true));
    x += 4 + len;
  }
  return plain;
}

/**
 * The sum of the uncompressed sizes the archive's central directory declares (read without inflating anything), or null when it cannot be read.
 * Zip64 sizes are read from the entry's extra field.
 */
export function declaredSize(b: Uint8Array): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const eocd = findEocd(b, dv);
  if (eocd < 0) return null;
  const dir = directoryAt(b, dv, eocd);
  let at = dir.at;
  let total = 0;
  for (let n = 0; n < dir.count; n++) {
    if (at + 46 > b.length || dv.getUint32(at, true) !== 0x02014b50) return null;
    const size = dv.getUint32(at + 24, true);
    const nameLen = dv.getUint16(at + 28, true);
    const extraLen = dv.getUint16(at + 30, true);
    const commentLen = dv.getUint16(at + 32, true);
    const from = at + 46 + nameLen;
    total += size === 0xffffffff ? zip64Size(dv, from, from + extraLen, size) : size;
    at += 46 + nameLen + extraLen + commentLen;
  }
  return total;
}

type Sniffed = { name: string; head: Uint8Array };

/** Reads the first 64 bytes of one entry and hands them over once (on 64 bytes, on its end, or on an error), then stops inflating it. */
function readHead(f: { ondata: unknown; start: () => void; terminate: () => void }, done: (head: Uint8Array) => void): void {
  let head = new Uint8Array(0);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    done(head);
  };
  f.ondata = (err: unknown, chunk: Uint8Array, final: boolean) => {
    if (err) return finish();
    if (head.length < 64) {
      const m = new Uint8Array(Math.min(64, head.length + chunk.length));
      m.set(head);
      m.set(chunk.subarray(0, m.length - head.length), head.length);
      head = m;
    }
    if (head.length < 64 && !final) return;
    finish();
    try {
      f.terminate();
    } catch {
      /* already ended */
    }
  };
  f.start();
}

/** List the pictures and read only the first 64 bytes of each; also add up the sizes the entries declare. */
function sniff(data: Uint8Array): { pictures: Sniffed[]; declared: number; unknownSize: boolean } {
  const pictures: Sniffed[] = [];
  let declared = 0;
  let unknownSize = false;
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.register(UnzipPassThrough);
  unzip.onfile = (f) => {
    if (typeof f.originalSize === "number") declared += f.originalSize;
    else unknownSize = true;
    if (!MEDIA_FOLDERS.some((d) => f.name.startsWith(d)) || f.name.endsWith("/") || pictures.length >= MAX_PICTURES_SNIFFED) return;
    readHead(f as never, (head) => pictures.push({ name: f.name, head }));
  };
  // Fed in small slices: one push of a whole archive would inflate a bomb's picture entirely (a gigabyte) before the first 64 bytes could be taken.
  for (let at = 0; at < data.length; at += SLICE) unzip.push(data.subarray(at, Math.min(at + SLICE, data.length)), at + SLICE >= data.length);
  return { pictures, declared, unknownSize };
}

/** The same bytes when nothing needs replacing (or when the file is not a zip, or cannot be read: silurus then says what is wrong). */
export function prepass(data: ArrayBuffer, maxUnzipped = MAX_UNZIPPED_BYTES): PrepassReport {
  const same = (skipped: string | null): PrepassReport => ({ data, replaced: [], skipped });
  try {
    const bytes = new Uint8Array(data);
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return same("not a zip");
    const central = declaredSize(bytes);
    if (central !== null && central > maxUnzipped) return { data, replaced: [], skipped: "declares too much", tooBig: true };
    const { pictures, declared, unknownSize } = sniff(bytes);
    const bad = pictures.filter((p) => !decodable(p.head)).map((p) => p.name);
    if (bad.length === 0) return same(null);
    if (unknownSize || declared > MAX_REWRITE_BYTES) return same("too large to rewrite");
    const files: Record<string, Uint8Array<ArrayBuffer>> = unzipSync(bytes) as Record<string, Uint8Array<ArrayBuffer>>;
    const gray = grayPng();
    for (const n of bad) if (files[n]) files[n] = gray;
    const zipped = zipSync(files, { level: 1 });
    return { data: zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer, replaced: bad, skipped: null };
  } catch (e) {
    return same(String(e instanceof Error ? e.message : e).slice(0, 100));
  }
}
