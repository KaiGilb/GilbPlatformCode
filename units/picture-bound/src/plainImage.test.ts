// @vitest-environment node
// The plain-picture check fails closed for every kind, and reads the frames of a GIF, an APNG and a WebP as the SVG path does.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { depthWeight, plainImageRefusal, PLAIN_MAX_ANIMATED_FRAME_PIXELS, PLAIN_MAX_FRAME_PIXELS, PLAIN_MAX_FRAMES, PLAIN_MAX_WEIGHTED } from "./plainImage";
import { heifBitDepth, heifLargest, readImageSize } from "./imageSize";
import { animWebp, avif, bmp, gif, ico, jxl, png, REAL, tiff, unknown } from "../test/plainShapes.testkit";

describe("real small pictures of every kind are shown (no false refusal)", () => {
  it.each(Object.entries(REAL))("%s", (_k, bytes) => expect(plainImageRefusal(bytes)).toBeNull());
  it("a 3-frame animation of each kind is shown", () => {
    expect(plainImageRefusal(gif(16, 16, 16, 16, 3))).toBeNull();
    expect(plainImageRefusal(png(16, 16, 3, [[16, 16], [16, 16], [16, 16]]))).toBeNull();
    expect(plainImageRefusal(animWebp(16, 16, [[16, 16], [16, 16], [16, 16]]))).toBeNull();
  });
  it("a bitmap, an icon and an AVIF at ordinary sizes", () => {
    expect(plainImageRefusal(bmp(4000, 3000))).toBeNull();
    expect(plainImageRefusal(ico(0, 0, { png: [256, 256] }))).toBeNull();
    expect(plainImageRefusal(ico(0, 0, { bmp: [256, 256] }))).toBeNull();
    expect(plainImageRefusal(avif([[4000, 3000]]))).toBeNull();
  });
});

describe("a kind we do not size is refused, whatever the name", () => {
  it("unknown bytes", () => expect(plainImageRefusal(unknown())).toBe("unreadable"));
  it("no bytes, one byte", () => {
    expect(plainImageRefusal(new Uint8Array(0))).toBe("unreadable");
    expect(plainImageRefusal(new Uint8Array([0x89]))).toBe("unreadable");
  });
  it("TIFF bytes (a .png name holding a 100,000 x 100,000 TIFF)", () => expect(plainImageRefusal(tiff())).toBe("unreadable"));
  describe("HEIC and HEIF (an iPhone's pictures)", () => {
    const real = (n: string) => new Uint8Array(readFileSync(path.join(__dirname, "../test/__fixtures__/heic", n)));
    it.each(["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"])("the brand %s is read, by the largest ispe: in as a major brand or as a compatible one", (b) => {
      expect(plainImageRefusal(avif([[4032, 3024]], [b, "xxxx"]))).toBeNull();
      expect(plainImageRefusal(avif([[4032, 3024]], ["xxxx", "xxxx", b]))).toBeNull();
      expect(plainImageRefusal(avif([[16, 16], [20000, 20000]], [b, "mif1"], 5000))).toBe("too-big");
    });
    it("a HEIC of 20,000 x 20,000 is refused (400 MP), one of exactly 49 MP is shown, one of 49 MP plus a pixel is refused", () => {
      expect(plainImageRefusal(avif([[20000, 20000]], ["heic", "mif1", "heic"]))).toBe("too-big");
      expect(plainImageRefusal(avif([[7000, 7000]], ["heic", "mif1", "heic"]))).toBeNull();
      expect(plainImageRefusal(avif([[7000, 7001]], ["heic", "mif1", "heic"]))).toBe("too-big");
    });
    it("a HEIC with no ispe, or an ispe of zero, is unreadable", () => {
      expect(plainImageRefusal(avif([], ["heic", "mif1", "heic"]))).toBe("unreadable");
      expect(plainImageRefusal(avif([[0, 0]], ["heic", "mif1", "heic"]))).toBe("unreadable");
    });
    it("an ftyp box with no HEIF brand (an MP4's isom) is unreadable, whatever ispe it holds", () => {
      expect(plainImageRefusal(avif([[16, 16]], ["isom", "iso2", "mp41"]))).toBe("unreadable");
    });
    it("a real HEIC photo (sips from a 320 x 200 JPEG) is shown", () => {
      expect(plainImageRefusal(real("photo-320x200.heic"))).toBeNull();
    });
    it("a real grid HEIC (sips, from a made-up 1100 x 300 picture: tiles of 512 x 512 and a whole picture of 1100 x 300) is sized by its largest ispe", () => {
      const grid = real("grid-1100x300.heic");
      expect(heifLargest(grid)).toEqual({ width: 1100, height: 300 });
      expect(readImageSize(grid)).toEqual({ width: 512, height: 512 });
      expect(plainImageRefusal(grid)).toBeNull();
    });
    it("the same grid file with the whole picture's ispe made 20,000 x 20,000 is refused, though its first ispe (the tile) is small", () => {
      const grid = real("grid-1100x300.heic");
      const dv = new DataView(grid.buffer, grid.byteOffset, grid.length);
      let at = -1;
      for (let i = 4; i + 16 <= grid.length; i++) if (String.fromCharCode(...grid.subarray(i, i + 4)) === "ispe" && dv.getUint32(i + 8) === 1100) at = i;
      expect(at).toBeGreaterThan(0);
      const big = new Uint8Array(grid);
      new DataView(big.buffer).setUint32(at + 8, 20000);
      new DataView(big.buffer).setUint32(at + 12, 20000);
      expect(plainImageRefusal(big)).toBe("too-big");
    });
  });
  it("JPEG XL", () => expect(plainImageRefusal(jxl())).toBe("unreadable"));
  it("an SVG, an HTML page and a PDF given as a picture", () => {
    expect(plainImageRefusal(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'))).toBe("unreadable");
    expect(plainImageRefusal(new TextEncoder().encode("<html><body>hi</body></html>"))).toBe("unreadable");
    expect(plainImageRefusal(new TextEncoder().encode("%PDF-1.4\n%%EOF\n"))).toBe("unreadable");
  });
});

describe("a BMP, an AVIF or an icon whose size cannot be read is refused", () => {
  it("a BMP with a DIB header of a size no decoder knows", () => expect(plainImageRefusal(bmp(10, 10, 0xdeadbeef))).toBe("unreadable"));
  it("a BMP of zero width", () => expect(plainImageRefusal(bmp(0, 10))).toBe("unreadable"));
  it("a giant BMP", () => expect(plainImageRefusal(bmp(30000, 30000))).toBe("too-big"));
  it("an AVIF with no ispe box", () => expect(plainImageRefusal(avif([]))).toBe("unreadable"));
  it("an AVIF whose ispe is zero", () => expect(plainImageRefusal(avif([[0, 0]]))).toBe("unreadable"));
  it("a giant AVIF", () => expect(plainImageRefusal(avif([[30000, 30000]]))).toBe("too-big"));
  it("an AVIF with a small ispe first and a giant one after 4 KiB (the old reader stopped at 4 KiB)", () => {
    expect(plainImageRefusal(avif([[16, 16], [30000, 30000]], ["avif", "mif1"], 5000))).toBe("too-big");
    expect(plainImageRefusal(avif([[16, 16]], ["avif", "mif1"], 5000))).toBeNull();
  });
  it("an icon with no entry, and one whose entry points past the end", () => {
    const none = ico(16, 16, { png: [16, 16] });
    none[4] = 0;
    expect(plainImageRefusal(none)).toBe("unreadable");
    const past = ico(16, 16, { png: [16, 16] });
    past.set([200, 0, 0, 0], 18);
    expect(plainImageRefusal(past)).toBe("unreadable");
  });
  it("an icon (and a cursor) whose entry says 16 x 16 and whose picture inside says 30,000 x 30,000", () => {
    expect(plainImageRefusal(ico(16, 16, { png: [30000, 30000] }))).toBe("too-big");
    expect(plainImageRefusal(ico(16, 16, { bmp: [30000, 30000] }))).toBe("too-big");
    expect(plainImageRefusal(ico(16, 16, { png: [30000, 30000] }, 2))).toBe("too-big");
  });
});

describe("frames: the largest frame, and frames times pixels", () => {
  it("a GIF with a small screen and a big image descriptor", () => {
    expect(plainImageRefusal(gif(16, 16, 20000, 20000))).toBe("too-big");
    expect(plainImageRefusal(gif(16, 16, 20000, 20000, 3))).toBe("too-big");
  });
  it("a GIF with a screen of 16 x 16 and a second frame that is big", () => {
    const small = gif(16, 16, 16, 16, 1);
    const big = gif(16, 16, 20000, 20000, 1);
    const two = Uint8Array.from([...small.subarray(0, small.length - 1), ...big.subarray(13)]);
    expect(plainImageRefusal(two)).toBe("too-big");
  });
  it("an APNG with acTL 5,000", () => expect(plainImageRefusal(png(16, 16, 5000))).toBe("too-big"));
  it("an APNG with acTL at the limit is shown, one over is refused", () => {
    expect(plainImageRefusal(png(16, 16, PLAIN_MAX_FRAMES))).toBeNull();
    expect(plainImageRefusal(png(16, 16, PLAIN_MAX_FRAMES + 1))).toBe("too-big");
  });
  it("an APNG with a header of 16 x 16 and an fcTL of 20,000 x 20,000", () => expect(plainImageRefusal(png(16, 16, 2, [[16, 16], [20000, 20000]]))).toBe("too-big"));
  it("an APNG with more fcTL frames than its acTL says", () => expect(plainImageRefusal(png(16, 16, 1, Array.from({ length: 1001 }, () => [16, 16] as [number, number])))).toBe("too-big"));
  it("an animated WebP with a big ANMF frame", () => expect(plainImageRefusal(animWebp(16, 16, [[16, 16], [20000, 20000]]))).toBe("too-big"));
  it("an animated WebP with more frames than the limit", () => expect(plainImageRefusal(animWebp(16, 16, Array.from({ length: PLAIN_MAX_FRAMES + 1 }, () => [16, 16] as [number, number])))).toBe("too-big"));
  it("frames times pixels at the bound is shown, one frame over is refused (GIF)", () => {
    const side = 1800, frames = Math.floor(PLAIN_MAX_FRAME_PIXELS / (side * side));
    expect(frames).toBeLessThanOrEqual(PLAIN_MAX_FRAMES);
    expect(plainImageRefusal(gif(side, side, side, side, frames))).toBeNull();
    expect(plainImageRefusal(gif(side, side, side, side, frames + 1))).toBe("too-big");
  });
  it("an animation's frame over 10 MP is refused (Firefox keeps every big frame: +4.2 GB measured for 10 x 100 MP); a still picture of the same size is shown", () => {
    const ok = 3162, over = 3163;
    expect(ok * ok).toBeLessThanOrEqual(PLAIN_MAX_ANIMATED_FRAME_PIXELS);
    expect(over * over).toBeGreaterThan(PLAIN_MAX_ANIMATED_FRAME_PIXELS);
    expect(plainImageRefusal(gif(ok, ok, ok, ok, 2))).toBeNull();
    expect(plainImageRefusal(gif(over, over, over, over, 2))).toBe("too-big");
    expect(plainImageRefusal(gif(10000, 10000, 10000, 10000, 10))).toBe("too-big");
    expect(plainImageRefusal(png(over, over, 2))).toBe("too-big");
    expect(plainImageRefusal(animWebp(over, over, [[over, over], [over, over]]))).toBe("too-big");
    expect(plainImageRefusal(gif(over, over, over, over, 1))).toBeNull();
    expect(plainImageRefusal(png(7000, 7000, null))).toBeNull();
  });
  it("one frame over 49 MP is refused, in each of the three kinds", () => {
    expect(plainImageRefusal(gif(7000, 7001, 7000, 7001))).toBe("too-big");
    expect(plainImageRefusal(png(7000, 7001, null))).toBe("too-big");
    expect(plainImageRefusal(animWebp(7000, 7001, [[16, 16]]))).toBe("too-big");
  });
  it("a PNG, GIF or WebP whose size cannot be read is refused", () => {
    expect(plainImageRefusal(png(0, 0, null))).toBe("unreadable");
    expect(plainImageRefusal(gif(0, 0, 0, 0))).toBe("unreadable");
  });
});

describe("the bound is on pixels times what the browser decodes (weight 1 for 8 bits a channel or fewer, 2 for more)", () => {
  const E = PLAIN_MAX_WEIGHTED;
  const real = (n: string) => new Uint8Array(readFileSync(path.join(__dirname, "../test/__fixtures__", n)));
  it("the bound is 49 million weighted pixels, and 16 bits count twice", () => {
    expect(E).toBe(49_000_000);
    expect([1, 2, 8].map(depthWeight)).toEqual([1, 1, 1]);
    expect([10, 12, 16].map(depthWeight)).toEqual([2, 2, 2]);
  });
  it("an iPhone 48 MP photo (8064 x 6048 = 48.8 MP, 8-bit) is shown, as a HEIC with its pixi and as a JPEG-sized HEIC", () => {
    expect(8064 * 6048).toBeLessThan(E);
    expect(plainImageRefusal(avif([[8064, 6048]], ["heic", "mif1"], 0, [8, 8, 8]))).toBeNull();
    expect(plainImageRefusal(avif([[8064, 6048]], ["heic", "mif1"]))).toBeNull();
  });
  describe("PNG: the IHDR bit depth", () => {
    it("8 bits: exactly 49 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(png(7000, 7000, null))).toBeNull();
      expect(plainImageRefusal(png(7000, 7001, null))).toBe("too-big");
    });
    it("1 bit counts once: exactly 49 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(png(7000, 7000, null, [], 1))).toBeNull();
      expect(plainImageRefusal(png(7000, 7001, null, [], 1))).toBe("too-big");
    });
    it("16 bits counts twice: exactly 24.5 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(png(4900, 5000, null, [], 16))).toBeNull();
      expect(plainImageRefusal(png(4900, 5001, null, [], 16))).toBe("too-big");
      expect(plainImageRefusal(png(7000, 7000, null, [], 16))).toBe("too-big");
    });
  });
  describe("GIF and WebP are 8-bit: exactly 49 MP is shown, one pixel over is refused", () => {
    it("GIF", () => {
      expect(plainImageRefusal(gif(7000, 7000, 7000, 7000))).toBeNull();
      expect(plainImageRefusal(gif(7000, 7001, 7000, 7001))).toBe("too-big");
    });
    it("WebP", () => {
      expect(plainImageRefusal(animWebp(7000, 7000, [[16, 16]]))).toBeNull();
      expect(plainImageRefusal(animWebp(7000, 7001, [[16, 16]]))).toBe("too-big");
    });
  });
  describe("HEIC and AVIF: the pixi bits per channel", () => {
    it("reads the largest depth any pixi gives, and 8 when there is none", () => {
      expect(heifBitDepth(avif([[16, 16]]))).toBe(8);
      expect(heifBitDepth(avif([[16, 16]], undefined, 0, [8, 8, 8]))).toBe(8);
      expect(heifBitDepth(avif([[16, 16]], undefined, 0, [10, 10, 10]))).toBe(10);
      expect(heifBitDepth(avif([[16, 16]], undefined, 0, [8, 12]))).toBe(12);
      expect(heifBitDepth(avif([[16, 16]], undefined, 5000, [16]))).toBe(16);
    });
    it("a real AVIF (avif.pixi says 8, 8, 8) reads 8", () => expect(heifBitDepth(REAL.avif)).toBe(8));
    it("8 bits: exactly 49 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(avif([[7000, 7000]], undefined, 0, [8, 8, 8]))).toBeNull();
      expect(plainImageRefusal(avif([[7000, 7001]], undefined, 0, [8, 8, 8]))).toBe("too-big");
    });
    it("10 bits counts twice: exactly 24.5 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(avif([[4900, 5000]], undefined, 0, [10, 10, 10]))).toBeNull();
      expect(plainImageRefusal(avif([[4900, 5001]], undefined, 0, [10, 10, 10]))).toBe("too-big");
    });
  });
  describe("BMP: the bits per pixel (over 32 is more than 8 bits a channel)", () => {
    it("24 bits per pixel: exactly 49 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(bmp(7000, 7000))).toBeNull();
      expect(plainImageRefusal(bmp(7000, 7001))).toBe("too-big");
    });
    it("32 bits per pixel is still 8 bits a channel: exactly 49 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(bmp(7000, 7000, 40, 32))).toBeNull();
      expect(plainImageRefusal(bmp(7000, 7001, 40, 32))).toBe("too-big");
    });
    it("64 bits per pixel counts twice: exactly 24.5 MP is shown, one pixel over is refused", () => {
      expect(plainImageRefusal(bmp(4900, 5000, 40, 64))).toBeNull();
      expect(plainImageRefusal(bmp(4900, 5001, 40, 64))).toBe("too-big");
    });
    it("the 16-byte OS/2 header is read (F4): a real 100 x 100 file is shown, a built one of 49 MP is shown and over it is refused", () => {
      expect(plainImageRefusal(real("bmp/os2-dib16-100x100.bmp"))).toBeNull();
      expect(readImageSize(real("bmp/os2-dib16-100x100.bmp"))).toEqual({ width: 100, height: 100 });
      expect(plainImageRefusal(bmp(7000, 7000, 16, 1))).toBeNull();
      expect(plainImageRefusal(bmp(7000, 7001, 16, 1))).toBe("too-big");
    });
    it("a bitmap too short to hold its bits per pixel is unreadable, not a thrown error", () => {
      expect(plainImageRefusal(bmp(10, 10).subarray(0, 28))).toBe("unreadable");
    });
  });
});
