// @vitest-environment node
// B20 Part 0 step 4, THE BELT: the next way past the picture bounds is found here, not by a tester round.
// Every SVG file in the hostile folders (FILEVIEW_BELT_DIRS, colon-separated; default the folders of QA rounds 5 and 6 and of B18) is run through `boundSvg`.
// What `boundSvg` lets through is drawn by the REAL resvg in a child process (scripts/meter/fileview-belt-render.mjs), and the test fails if the library's
// own memory grew by more than the allowed pictures may cost (measured: resvg-wasm's `external` plus `arrayBuffers` grows by the decoded picture, +1,524 MB for a
// 40,000 x 40,000 PNG header; for the allowed bounds, 50 MP a picture and 100 MP together, the real-data worst measured B21 is +522 MB (two 50 MP PNGs of real data), +330 MB for one 50 MP). That is the library's own answer, not our sniffing, so it does not share our mistakes.
// The files of 64 KiB or less from those folders are kept in the repo (__fixtures__/belt, prefixed with the folder's name), so the belt runs without the testers' folders;
// the folders themselves are read too when they are there (they hold the big ones). Folders that are not there are skipped.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { plainImageRefusal } from "@kaigilb/gilbplatformcode-picture-bound";
import { animWebp, avif, bmp, gif, ico, jxl, png, REAL, tiff, unknown } from "../test/plainShapes.testkit";
import { boundSvg } from "@kaigilb/gilbplatformcode-svg-bound";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "../test/fixtures/belt");
const DIRS = [FIXTURES, ...(process.env.FILEVIEW_BELT_DIRS ?? "").split(":")].filter((d) => existsSync(d));
/** More growth than this is more than the bounds allow: the worst allowed file measured +522 MB (B21), a 40,000 x 40,000 header +1,524 MB. */
const LIMIT_MB = 600;

const files = DIRS.flatMap((d) => readdirSync(d).filter((f) => /\.svgz?$/.test(f)).map((f) => join(d, f)));
// A file with no `data:` anywhere (even through a character reference) holds no picture to decode.
const mayHoldPicture = (b: Buffer) => b[0] === 0x1f || /d[^a-z]{0,12}a[^a-z]{0,12}t[^a-z]{0,12}a[^a-z]{0,12}:|&#|&[a-z]+;|%/i.test(b.toString("latin1"));

describe.skipIf(files.length === 0)(`the belt: what boundSvg passes, the real resvg does not grow past ${LIMIT_MB} MB for (${files.length} files)`, () => {
  const work = files.length ? mkdtempSync(join(tmpdir(), "belt-")) : "";
  /** What boundSvg lets through is drawn by the real resvg; the growth must stay under the limit. Returns the growth in MB, or null when boundSvg refused the file. */
  const drawnGrowth = async (bytes: Uint8Array): Promise<{ mb: number; out: string } | null> => {
    const passed = await boundSvg(bytes);
    if (typeof passed === "string") return null;
    const copy = join(work, "one.svg");
    writeFileSync(copy, passed);
    const out = execFileSync(process.execPath, [join(__dirname, "../test/belt-render.mjs"), copy], { encoding: "utf8", timeout: 90_000 });
    return { mb: Number(/growth-mb (-?\d+)/.exec(out)?.[1] ?? NaN), out };
  };
  it.each(files.map((f) => [f.startsWith(FIXTURES) ? "__fixtures__/belt" + f.slice(FIXTURES.length) : f, f]))("%s", async (_n, file) => {
    const bytes = readFileSync(file!);
    if (!mayHoldPicture(bytes)) return;
    const g = await drawnGrowth(new Uint8Array(bytes));
    if (g) expect(g.mb, g.out).toBeLessThan(LIMIT_MB);
  }, 120_000);

  // B21 Part 2 (QA round 7 R3): rows built here, so no file in the repo passes 64 KiB. A REAL JPEG (8 x 8, 704 bytes: a photo shrunk by macOS `sips`, its ICC and EXIF segments cut out) with its frame header
  // made 30,000 x 30,000, in the shapes that hid the size: comment segments in front (the frame header lies past the first 4,096 characters of base64: N2), and `FF 00` in front (R1: a walker that reads it as a
  // marker lands on a fake 4 x 4 frame header 65,535 bytes on). If boundSvg lets one through, the real resvg grows by more than the limit and the row goes red.
  const REAL_JPEG = Buffer.from("/9j/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwACAgICAgIDAgIDBQMDAwUGBQUFBQYIBgYGBgYICggICAgICAoKCgoKCgoKDAwMDAwMDg4ODg4PDw8PDw8PDw8P/9sAQwECAgIEBAQHBAQHEAsJCxAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ/90ABAAB/9oADAMBAAIRAxEAPwDZ/aW8baNKtq2lW8lvcx2zR3sjzMySyh2YOiElV+UgcAHj8/ij/hNP9uve/wBoTpcfjXxtXheFuRYeWT0na3ol2XketnmMgqkb0k3Z3d5XfvS39622miWiXW7f/9k=", "base64");
  const FAKE_SOF = Buffer.from([0xff, 0xc0, 0, 17, 8, 0, 4, 0, 4, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const com = (n: number) => Buffer.concat([Buffer.from([0xff, 0xfe, (n + 2) >> 8, (n + 2) & 255]), Buffer.alloc(n, 0x41)]);
  const APP0 = Buffer.from([0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  /** The bytes with `ins` put in at `at` (after the start of image, or after the first segment of 18 bytes), padded so that a fake frame header stands where a length of 65,535 lands. */
  const steer = (jpg: Buffer, ins: number[], after: "soi" | "app0") => {
    const body = after === "app0" ? Buffer.concat([jpg.subarray(0, 2), APP0, jpg.subarray(2)]) : jpg;
    const cut = after === "app0" ? 2 + APP0.length : 2;
    const head = Buffer.concat([body.subarray(0, cut), Buffer.from(ins), body.subarray(cut)]);
    return Buffer.concat([head, Buffer.alloc(Math.max(0, cut + 2 + 0xffff - head.length), 0x20), FAKE_SOF]);
  };
  const svgOfJpeg = (jpg: Buffer) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="100"><image width="100" height="100" xlink:href="data:image/jpeg;base64,${jpg.toString("base64")}"/></svg>`);
  const rows = (w: number, h: number): Array<[string, Buffer]> => [
    ["real jpeg, 5,000 bytes of comments before the frame header (N2)", Buffer.concat([REAL_JPEG.subarray(0, 2), com(5000), REAL_JPEG.subarray(2)])],
    ["real jpeg, 60,000 bytes of comments before the frame header (N2)", Buffer.concat([REAL_JPEG.subarray(0, 2), com(60000), REAL_JPEG.subarray(2)])],
    ["real jpeg, FF 00 FF FF after the start of image, a fake 4 x 4 header 65,535 bytes on (R1, q23/q44/q45)", steer(REAL_JPEG, [0xff, 0, 0xff, 0xff], "soi")],
    ["real jpeg, FF 00 FF FF after the first segment (R1)", steer(REAL_JPEG, [0xff, 0, 0xff, 0xff], "app0")],
    ["real jpeg, fill bytes then FF 00 then FF FF (R1)", steer(REAL_JPEG, [0xff, 0xff, 0xff, 0, 0xff, 0xff], "soi")],
  ].map(([n, jpg]) => {
    // the frame header's place shifts with what was put in front of it: find it again, past any segment of the row
    const c = Buffer.from(jpg as Buffer);
    const at = c.indexOf(Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x08, 0x00, 0x08]));
    c.writeUInt16BE(h, at + 5);
    c.writeUInt16BE(w, at + 7);
    return [n as string, c] as [string, Buffer];
  });
  it.each(rows(30000, 30000))("built row at 30,000 x 30,000: %s", async (_n, jpg) => {
    const g = await drawnGrowth(svgOfJpeg(jpg));
    if (g) expect(g.mb, g.out).toBeLessThan(LIMIT_MB);
  }, 120_000);
  it.each(rows(8, 8))("the same rows at their real 8 x 8 size are let through (no false refusal): %s", async (_n, jpg) => {
    expect(typeof (await boundSvg(svgOfJpeg(jpg)))).toBe("object");
  }, 120_000);
  // B22 Part 1 (QA round 8, S2): the plain viewer's own decision (`plainImageRefusal`, the function useFileViewPhase calls) over the same built rows and the shapes the browsers' decoders read but resvg's does not:
  // a zero-length segment (p1), a DHP jump to a fake small header (p2), a small header in front of the big one (p3), and a big header inside an APP segment's body. None may be passed on to the browser.
  const sofAt = (c: Buffer) => c.indexOf(Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x08, 0x00, 0x08]));
  const bigAs = (jpg: Buffer, w: number, h: number) => { const c = Buffer.from(jpg); const at = sofAt(c); c.writeUInt16BE(h, at + 5); c.writeUInt16BE(w, at + 7); return c; };
  const plainRows = (): Array<[string, Buffer]> => {
    const big = bigAs(REAL_JPEG, 22000, 22000);
    const dhpHead = Buffer.concat([big.subarray(0, 2), Buffer.from([0xff, 0xde, 0xff, 0xff]), big.subarray(2)]);
    return [
      ["p1: zero-length segment (FF ED 00 00) in front of the frame header", Buffer.concat([big.subarray(0, 2), APP0, Buffer.from([0xff, 0xed, 0, 0]), big.subarray(2)])],
      ["p2: DHP (FF DE FF FF) jump to a fake 4 x 4 header 65,535 bytes on", Buffer.concat([dhpHead, Buffer.alloc(Math.max(0, 4 + 0xffff - dhpHead.length), 0x20), FAKE_SOF])],
      ["p3: a small frame header in front of the big one", Buffer.concat([big.subarray(0, 2), FAKE_SOF, big.subarray(2)])],
      ["a big frame header inside an APP1 body, the real one 8 x 8", Buffer.concat([REAL_JPEG.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 40]), big.subarray(2, 40), REAL_JPEG.subarray(2)])],
      ...rows(30000, 30000).map(([n, c]) => ["the SVG row, as a plain file: " + n, c] as [string, Buffer]),
    ];
  };
  it.each(plainRows())("the plain viewer refuses (never passes to the browser): %s", (_n, jpg) => {
    expect(plainImageRefusal(new Uint8Array(jpg))).not.toBeNull();
  });
  it.each(rows(8, 8))("the plain viewer shows the same rows at their real 8 x 8 size: %s", (_n, jpg) => {
    expect(plainImageRefusal(new Uint8Array(jpg))).toBeNull();
  });
  // B23a Part 1: the plain viewer fails closed for EVERY kind. Each shape is built here; none may be passed on to the browser. Their real small twins are shown.
  const plainKindRows: Array<[string, Uint8Array]> = [
    ["unknown bytes", unknown()],
    ["TIFF bytes (a .png name, 100,000 x 100,000)", tiff()],
    ["a HEIC with a giant ispe after 4 KiB", avif([[16, 16], [30000, 30000]], ["heic", "mif1"], 5000)],
    ["JPEG XL", jxl()],
    ["a BMP with a DIB header no decoder knows", bmp(10, 10, 0xdeadbeef)],
    ["an AVIF with no ispe box", avif([])],
    ["an AVIF with a giant ispe after 4 KiB", avif([[16, 16], [30000, 30000]], ["avif", "mif1"], 5000)],
    ["an icon whose entry says 16 x 16 and whose PNG says 30,000 x 30,000", ico(16, 16, { png: [30000, 30000] })],
    ["a GIF with a 16 x 16 screen and a 20,000 x 20,000 descriptor", gif(16, 16, 20000, 20000)],
    ["an APNG with acTL 5,000", png(16, 16, 5000)],
    ["an APNG with a 20,000 x 20,000 fcTL", png(16, 16, 2, [[16, 16], [20000, 20000]])],
    ["an animated WebP with a 20,000 x 20,000 ANMF", animWebp(16, 16, [[16, 16], [20000, 20000]])],
  ];
  it.each(plainKindRows)("the plain viewer refuses (never passes to the browser): %s", (_n, bytes) => {
    expect(plainImageRefusal(bytes)).not.toBeNull();
  });
  it.each(Object.entries(REAL))("the plain viewer shows the real small %s", (_k, bytes) => {
    expect(plainImageRefusal(bytes)).toBeNull();
  });
  it("the plain viewer shows a 3-frame GIF, APNG and WebP", () => {
    for (const a of [gif(16, 16, 16, 16, 3), png(16, 16, 3, [[16, 16], [16, 16], [16, 16]]), animWebp(16, 16, [[16, 16], [16, 16], [16, 16]])]) expect(plainImageRefusal(a)).toBeNull();
  });
  it("the real JPEG is 8 x 8 and its frame header is the one the rows rewrite", () => {
    expect(REAL_JPEG.indexOf(Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x08, 0x00, 0x08]))).toBeGreaterThan(0);
  });
  it("cleans up", () => rmSync(work, { recursive: true, force: true }));
});
