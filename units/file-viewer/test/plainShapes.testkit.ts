// Pictures built in code for the plain viewer's tests and belt. Real tiny files (made 2026-12-13 by ImageMagick, cwebp and sips from a 4 x 4 gradient) and the hostile shapes built around them.
const b64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));
export const REAL = {
  png: b64("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAMAAACeL25MAAAADFBMVEXlABqjAFxcAKMaAOUJTCGTAAAAFUlEQVQI12NgAAFGIGBgAgIGZiAAAACgABmGdE6eAAAAAElFTkSuQmCC"),
  gif: b64("R0lGODlhBAAEAPEAAOUAGqMAXFwAoxoA5SH5BAAAAAAALAAAAAAEAAQAAAIHhBEZwjI/CgA7"),
  bmp: b64("Qk1mAAAAAAAAADYAAAAoAAAABAAAAAQAAAABABgAAAAAADAAAAAAAAAAAAAAAAAAAAAAAAAA5QAa5QAa5QAa5QAaowBcowBcowBcowBcXACjXACjXACjXACjGgDlGgDlGgDlGgDl"),
  ico: b64("AAABAAEABAQAAAEAIAB4AAAAFgAAACgAAAAEAAAACAAAAAEAIAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAADlABr/5QAa/+UAGv/lABr/owBc/6MAXP+jAFz/owBc/1wAo/9cAKP/XACj/1wAo/8aAOX/GgDl/xoA5f8aAOX/AAAAAAAAAAAAAAAAAAAAAA=="),
  webp: b64("UklGRlQAAABXRUJQVlA4IEgAAADwAgCdASoEAAQAAgA0JagCdGuA/gGEAev/dgAMDWbYAAD++d3ZVk3/pQU+MjT//pQU+MjT//tof82f+506Qhf5EZpCFxOUAAA="),
  avif: b64("AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAAA+gABAAAAAAAAADAAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgQAMAAAAABRpc3BlAAAAAAAAAAQAAAAEAAAAEHBpeGkAAAAAAwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAA4bWRhdBIACggYBH2iAhoNCDIiGUeHhiGHnnnmgBUA/1wt8B0V7BOcC9uXAMd8t9oxhB2phQ=="),
};

const cat = (...p: ArrayLike<number>[]) => Uint8Array.from(p.flatMap((a) => Array.from(a)));
const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const le16 = (v: number) => [v & 255, (v >> 8) & 255];
const le24 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
const tag = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** A GIF with a logical screen of sw x sh and `frames` image descriptors each of dw x dh (one tiny data block each, no colour table). */
export function gif(sw: number, sh: number, dw: number, dh: number, frames = 1): Uint8Array {
  const one = cat([0x2c, 0, 0, 0, 0], le16(dw), le16(dh), [0, 2, 2, 0x4c, 0x01, 0]);
  return cat(tag("GIF89a"), le16(sw), le16(sh), [0, 0, 0], ...Array.from({ length: frames }, () => one), [0x3b]);
}

const chunk = (type: string, data: ArrayLike<number>) => cat(be32(data.length), tag(type), data, [0, 0, 0, 0]);
/** A PNG of w x h whose `acTL` says `acTL` frames (null: none) and with one `fcTL` per entry of `fcTLs` (each [w, h]). */
export function png(w: number, h: number, acTL: number | null, fcTLs: [number, number][] = [], depth = 8): Uint8Array {
  return cat(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    chunk("IHDR", cat(be32(w), be32(h), [depth, 6, 0, 0, 0])),
    acTL === null ? [] : chunk("acTL", cat(be32(acTL), be32(0))),
    ...fcTLs.map(([fw, fh], i) => chunk("fcTL", cat(be32(i), be32(fw), be32(fh), be32(0), be32(0), [0, 1, 0, 10, 0, 0]))),
    chunk("IDAT", [0x78, 0x9c, 0x03, 0, 0, 0, 0, 1]),
    chunk("IEND", []),
  );
}

/** An animated WebP: a canvas of cw x ch (VP8X) and one `ANMF` frame per entry of `frames` (each [w, h]; no image data inside). */
export function animWebp(cw: number, ch: number, frames: [number, number][]): Uint8Array {
  const vp8x = cat(tag("VP8X"), le32(10), [0x02, 0, 0, 0], le24(cw - 1), le24(ch - 1));
  const anim = cat(tag("ANIM"), le32(6), [0, 0, 0, 0, 0, 0]);
  const anmf = (w: number, h: number) => cat(tag("ANMF"), le32(16), le24(0), le24(0), le24(w - 1), le24(h - 1), le24(40), [0]);
  const body = cat(tag("WEBP"), vp8x, anim, ...frames.map(([w, h]) => anmf(w, h)));
  return cat(tag("RIFF"), le32(body.length), body);
}

/** A bitmap file header and a DIB header of `dib` bytes (40 is the usual one) saying w x h. */
export function bmp(w: number, h: number, dib = 40, bpp = 24): Uint8Array {
  return cat(tag("BM"), le32(54), [0, 0, 0, 0], le32(54), le32(dib), le32(w), le32(h), le16(1), le16(bpp), new Array(24).fill(0));
}

/** An icon file with ONE entry whose directory says ew x eh (0 is 256) and whose picture inside is a PNG or a bitmap saying iw x ih. */
export function ico(ew: number, eh: number, inner: { png: [number, number] } | { bmp: [number, number] }, type = 1): Uint8Array {
  const data = "png" in inner
    ? cat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), tag("IHDR"), be32(inner.png[0]), be32(inner.png[1]), [8, 6, 0, 0, 0])
    : cat(le32(40), le32(inner.bmp[0]), le32(inner.bmp[1] * 2), le16(1), le16(32), new Array(24).fill(0));
  return cat([0, 0, type, 0, 1, 0], [ew & 255, eh & 255, 0, 0, 1, 0, 32, 0], le32(data.length), le32(22), data);
}

/** An AVIF-shaped file: an `ftyp` box with these brands, `pad` bytes of a `free` box, then one `ispe` box per entry (each [w, h]), and a `pixi` box with these bits per channel when `pixi` is given. */
export function avif(ispes: [number, number][], brands = ["avif", "mif1", "avif"], pad = 0, pixi: number[] | null = null): Uint8Array {
  const ftyp = cat(be32(8 + 8 + 4 * (brands.length - 1)), tag("ftyp"), tag(brands[0]!), be32(0), ...brands.slice(1).map(tag));
  const free = pad ? cat(be32(8 + pad), tag("free"), new Array(pad).fill(0)) : [];
  return cat(ftyp, free, ...ispes.map(([w, h]) => cat(be32(20), tag("ispe"), be32(0), be32(w), be32(h))), pixi ? cat(be32(13 + pixi.length), tag("pixi"), be32(0), [pixi.length], pixi) : [], new Array(16).fill(0));
}

/** TIFF bytes (what a hostile `.png` name may hold): little-endian header, an IFD at 8 with a width and a length of 100,000. */
export const tiff = (): Uint8Array => cat(tag("II"), [42, 0], le32(8), le16(2), [0, 1, 4, 0, 1, 0, 0, 0], le32(100000), [1, 1, 4, 0, 1, 0, 0, 0], le32(100000), le32(0));
/** Bytes no known kind starts with. */
export const unknown = (): Uint8Array => new Uint8Array(200).fill(0x41);
/** A JPEG XL codestream start (what Chromium, Firefox and Safari all decode, b23/decodes.md). */
export const jxl = (): Uint8Array => cat([0xff, 0x0a], new Array(60).fill(0x11));
