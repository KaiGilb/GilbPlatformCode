// The two size limits the pre-pass applies by default, pinned at their edges. The app's tests give `prepass` a small limit of their own and do not
// reach these numbers, so a changed default would pass them. A zip is made small and its declared sizes are patched in the headers.
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { declaredSize, MAX_PICTURES_SNIFFED, MAX_REWRITE_BYTES, MAX_UNZIPPED_BYTES, prepass } from "./prepass";

const MIB = 1024 * 1024;
const JUNK = strToU8("this is not a picture at all, just words, long enough to be read as the first bytes of a file");
const NAME = "word/media/x.bin";
/** The size of the zip's other entry, which the patched size is added to. */
const TYPES = "<Types/>".length;

function zip(): Uint8Array {
  return zipSync({ "[Content_Types].xml": strToU8("<Types/>"), [NAME]: JUNK }, { level: 1 });
}
/** The offset of NAME's header with signature `sig`: the local one is the first place the name is written, the central one the last. */
function headerOf(z: Uint8Array, sig: number, nameAt: number, last: boolean): number {
  const bytes = Buffer.from(z);
  const at = (last ? bytes.lastIndexOf(Buffer.from(NAME)) : bytes.indexOf(Buffer.from(NAME))) - nameAt;
  expect(new DataView(z.buffer, z.byteOffset).getUint32(at, true)).toBe(sig);
  return at;
}
/** Declares `size` bytes for NAME in the central directory (what `declaredSize` and the too-big check read). */
function centralDeclares(size: number): ArrayBuffer {
  const z = zip();
  const at = headerOf(z, 0x02014b50, 46, true);
  new DataView(z.buffer, z.byteOffset).setUint32(at + 24, size, true);
  return z.slice().buffer;
}
/** Declares `size` bytes for NAME in its local header (what the entry stream reports as its original size). */
function localDeclares(size: number): ArrayBuffer {
  const z = zip();
  const at = headerOf(z, 0x04034b50, 30, false);
  new DataView(z.buffer, z.byteOffset).setUint32(at + 22, size, true);
  return z.slice().buffer;
}

describe("the pre-pass's default limits", () => {
  it("are 400 MiB unzipped, 256 MiB to rewrite and 5000 pictures looked at", () => {
    expect(MAX_UNZIPPED_BYTES).toBe(400 * MIB);
    expect(MAX_REWRITE_BYTES).toBe(256 * MIB);
    expect(MAX_PICTURES_SNIFFED).toBe(5000);
  });
  it("refuses an archive that declares one byte over 400 MiB unzipped, and opens one at the limit", () => {
    const over = centralDeclares(400 * MIB + 1 - TYPES);
    expect(declaredSize(new Uint8Array(over))).toBe(400 * MIB + 1);
    expect(prepass(over).tooBig).toBe(true);
    const at = centralDeclares(400 * MIB - TYPES);
    expect(declaredSize(new Uint8Array(at))).toBe(400 * MIB);
    expect(prepass(at).tooBig).toBeUndefined();
  });
  it("does not rewrite an archive whose entries declare more than 256 MiB, and rewrites one at the limit", () => {
    const over = prepass(localDeclares(256 * MIB + 1 - TYPES));
    expect(over.skipped).toBe("too large to rewrite");
    expect(over.replaced).toEqual([]);
    const at = prepass(localDeclares(256 * MIB - TYPES));
    expect(at.skipped).toBeNull();
    expect(at.replaced).toEqual([NAME]);
  });
});
