import { describe, expect, it } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import { declaredSize, decodable, prepass } from "./prepass";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const JUNK = strToU8("this is not a picture at all, just words, long enough to be read");
const SVG = strToU8('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');

function docx(media: Record<string, Uint8Array>): ArrayBuffer {
  const files: Record<string, Uint8Array> = { "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8("<w:document/>") };
  for (const [n, b] of Object.entries(media)) files[`word/media/${n}`] = b;
  const z = zipSync(files);
  return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
}

describe("prepass", () => {
  it("knows the formats a browser or silurus draws", () => {
    expect(decodable(PNG)).toBe(true);
    expect(decodable(JPEG)).toBe(true);
    expect(decodable(SVG)).toBe(true);
    expect(decodable(JUNK)).toBe(false);
    expect(decodable(new Uint8Array(0))).toBe(false);
  });

  it("leaves a file whose pictures are all fine exactly as it was", () => {
    const data = docx({ "a.png": PNG, "b.jpeg": JPEG, "c.svg": SVG });
    const r = prepass(data);
    expect(r.replaced).toEqual([]);
    expect(r.data).toBe(data);
  });

  it("puts a gray PNG in place of a picture a browser cannot decode, under the same name, and touches nothing else", () => {
    const data = docx({ "a.png": PNG, "bad.emfx": JUNK });
    const r = prepass(data);
    expect(r.replaced).toEqual(["word/media/bad.emfx"]);
    const files = unzipSync(new Uint8Array(r.data));
    expect(Object.keys(files).sort()).toEqual(["[Content_Types].xml", "word/document.xml", "word/media/a.png", "word/media/bad.emfx"]);
    expect(decodable(files["word/media/bad.emfx"]!.subarray(0, 64))).toBe(true);
    expect(Array.from(files["word/media/bad.emfx"]!.subarray(1, 4))).toEqual([0x50, 0x4e, 0x47]);
    expect(Array.from(files["word/media/a.png"]!)).toEqual(Array.from(PNG));
  });

  it("returns what it was given when the file is not a zip or is cut off", () => {
    const notZip = strToU8("hello").buffer.slice(0) as ArrayBuffer;
    expect(prepass(notZip).data).toBe(notZip);
    expect(prepass(notZip).skipped).toBe("not a zip");
    const cut = docx({ "bad.bin": JUNK }).slice(0, 60);
    const r = prepass(cut);
    expect(r.data).toBe(cut);
    expect(r.replaced).toEqual([]);
  });
});

describe("prepass on a zip bomb", () => {
  it("reads a picture's first bytes without inflating the whole entry", () => {
    // 40 MB of zeros in a picture entry, then a normal part: must finish fast and leave the file as it was.
    const big = new Uint8Array(40 * 1024 * 1024);
    big.set(PNG);
    const z = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/media/bomb.png": big }, { level: 1 });
    const data = z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer;
    const t0 = performance.now();
    const r = prepass(data);
    expect(r.replaced).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe("prepass size rule", () => {
  it("says too-big for an archive that declares more than the limit unzipped, before anything is inflated", () => {
    const big = new Uint8Array(5 * 1024 * 1024);
    const z = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/media/x.bin": big }, { level: 1 });
    const r = prepass(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer, 1024 * 1024);
    expect(r.tooBig).toBe(true);
    expect(r.replaced).toEqual([]);
  });
});

describe("declaredSize", () => {
  it("adds up the central directory's sizes without inflating", () => {
    const z = zipSync({ "a.xml": new Uint8Array(1000), "b.xml": new Uint8Array(2500) });
    expect(declaredSize(z)).toBe(3500);
    expect(declaredSize(new Uint8Array(10))).toBeNull();
  });
});
