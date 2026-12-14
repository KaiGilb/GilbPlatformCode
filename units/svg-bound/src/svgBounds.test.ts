// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MAX_PICTURE_PIXELS } from "@kaigilb/gilbplatformcode-picture-bound";
import { boundSvg, MAX_ALL_PICTURE_PIXELS, MAX_NESTING, MAX_SVG_PICTURE_PIXELS } from "./svgBounds";
import { MAX_ENTITY_EXPANSION } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { SVG_MAX_BYTES } from "@kaigilb/gilbplatformcode-svg-xml-kit";

const enc = (s: string) => new TextEncoder().encode(s);
const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (inner = "", head = "") => enc(`${head}<svg ${NS} width="10" height="10">${inner}</svg>`);
const text = (b: Uint8Array | string) => (typeof b === "string" ? b : new TextDecoder().decode(b));
const b64 = (b: Uint8Array | string) => Buffer.from(typeof b === "string" ? enc(b) : b).toString("base64");
const pad = (n: number) => `<!--${"x".repeat(Math.max(0, n - 7))}-->`;

/** The first bytes of a picture of this size (a header only: the pictures are never decoded). */
const png = (w: number, h: number) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};
const jpeg = (w: number, h: number) => {
  const b = new Uint8Array(20);
  b.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8]);
  new DataView(b.buffer).setUint16(7, h);
  new DataView(b.buffer).setUint16(9, w);
  return b;
};
const gif = (w: number, h: number) => {
  const b = new Uint8Array(13);
  b.set(enc("GIF89a"));
  new DataView(b.buffer).setUint16(6, w, true);
  new DataView(b.buffer).setUint16(8, h, true);
  return b;
};
const webp = (w: number, h: number) => {
  const b = new Uint8Array(30);
  b.set(enc("RIFF"));
  b.set(enc("WEBPVP8X"), 8);
  b.set([(w - 1) & 255, ((w - 1) >> 8) & 255, 0, (h - 1) & 255, ((h - 1) >> 8) & 255, 0], 24);
  return b;
};
const image = (mime: string, bytes: Uint8Array) => `<image href="data:image/${mime};base64,${b64(bytes)}" width="1" height="1"/>`;
const pictures = (...sizes: Array<[number, number]>) => svg(sizes.map(([w, h]) => image("png", png(w, h))).join(""));

describe("rule 1: gzip is opened in chunks and stopped at the limit", () => {
  it("opens a gzipped SVG and returns the plain bytes", async () => {
    const plain = svg("<rect/>");
    expect(text((await boundSvg(gzipSync(plain))) as Uint8Array)).toBe(text(plain));
  });

  it("a plain file is returned as it is (the same bytes)", async () => {
    const plain = svg("<rect/>");
    expect(await boundSvg(plain)).toBe(plain);
  });

  it("lets a gzip that opens to exactly SVG_MAX_BYTES through, and stops one byte more", async () => {
    const head = `<svg ${NS}>`;
    const tail = "</svg>";
    const body = (n: number) => enc(head + pad(n - head.length - tail.length) + tail);
    const exact = await boundSvg(gzipSync(body(SVG_MAX_BYTES)));
    expect((exact as Uint8Array).length).toBe(SVG_MAX_BYTES);
    expect(await boundSvg(gzipSync(body(SVG_MAX_BYTES + 1)))).toBe("too-big");
  });

  it("stops a small gzip that would open to 600 MB without opening it all", async () => {
    const zeros = Buffer.alloc(64 * 1024 * 1024, 0x20);
    const small = gzipSync(zeros);
    expect(small.length).toBeLessThan(100_000);
    expect(await boundSvg(small)).toBe("too-big");
  });

  it("says unreadable for gzip that is damaged, cut short, or inside gzip", async () => {
    expect(await boundSvg(Uint8Array.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3, 4, 5, 6]))).toBe("unreadable");
    expect(await boundSvg(gzipSync(svg("<rect/>")).subarray(0, 20))).toBe("unreadable");
    expect(await boundSvg(gzipSync(gzipSync(svg())))).toBe("unreadable");
  });

  it("a plain file over the limit is too big", async () => {
    expect(await boundSvg(new Uint8Array(SVG_MAX_BYTES + 1).fill(32))).toBe("too-big");
  });
});

describe("rule 2: entities", () => {
  const illustrator = enc(
    `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Adobe Illustrator -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [\n` +
      `\t<!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">\n\t<!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">\n\t<!ENTITY ns_graphs "http://ns.adobe.com/Graphs/1.0/">\n]>\n` +
      `<svg version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:x="&ns_extend;" xmlns:i="&ns_ai;" xmlns:graph="&ns_graphs;" width="10" height="10"><rect/></svg>`,
  );
  it("an Illustrator-shaped file with plain entities still passes", async () => {
    expect(await boundSvg(illustrator)).toBe(illustrator);
  });

  it("a DOCTYPE with an external id and no subset passes, even with a bracket in a quoted id", async () => {
    const b = svg("", '<!DOCTYPE svg PUBLIC "-//W3C//DTD [x] SVG//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">');
    expect(await boundSvg(b)).toBe(b);
  });

  it.each([
    ["a parameter entity", '<!ENTITY % p "x">'],
    ["a parameter entity written with extra spaces", '<!ENTITY   %   p   "x">'],
    ["an external SYSTEM entity", '<!ENTITY x SYSTEM "file:///etc/passwd">'],
    ["an external PUBLIC entity", '<!ENTITY x PUBLIC "-//X//Y" "http://example.com/x">'],
    ["an unparsed (NDATA) entity", '<!ENTITY x SYSTEM "a.gif" NDATA gif>'],
    ["a reference to a parameter entity in the subset", "%p;"],
    ["a cycle of two entities", '<!ENTITY a "&b;"><!ENTITY b "&a;">'],
    ["an entity that contains itself", '<!ENTITY a "x&a;x">'],
  ])("refuses %s", async (_name, decl) => {
    expect(await boundSvg(svg("", `<!DOCTYPE svg [${decl}]>`))).toBe("unreadable");
  });

  it("refuses a DOCTYPE that is never closed", async () => {
    expect(await boundSvg(svg("", '<!DOCTYPE svg [<!ENTITY a "x">'))).toBe("unreadable");
  });

  it("counts references x expanded length: exactly the limit passes, one more is too big (text and attributes alike)", async () => {
    const value = "a".repeat(1024);
    const head = `<!DOCTYPE svg [<!ENTITY a "${value}">]>`;
    const refs = MAX_ENTITY_EXPANSION / 1024;
    expect(refs).toBe(8192);
    const inText = (n: number) => svg(`<text>${"&a;".repeat(n)}</text>`, head);
    const inAttr = (n: number) => svg(`<g>${Array.from({ length: n }, () => '<rect id="&a;"/>').join("")}</g>`, head);
    expect(typeof (await boundSvg(inText(refs)))).toBe("object");
    expect(await boundSvg(inText(refs + 1))).toBe("too-big");
    expect(typeof (await boundSvg(inAttr(refs)))).toBe("object");
    expect(await boundSvg(inAttr(refs + 1))).toBe("too-big");
  });

  it("counts entities that refer to other entities (the quadratic and the laughing kind)", async () => {
    const big = "b".repeat(100_000);
    const head = `<!DOCTYPE svg [<!ENTITY a "${big}"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]>`;
    // c is 10 x 10 x 100,000 = 10,000,000 characters.
    expect(await boundSvg(svg('<text x="&c;"/>', head))).toBe("too-big");
    // b is 1,000,000: eight of them are 8,000,000 and pass; nine do not.
    expect(typeof (await boundSvg(svg(`<text>${"&b;".repeat(8)}</text>`, head)))).toBe("object");
    expect(await boundSvg(svg(`<text>${"&b;".repeat(9)}</text>`, head))).toBe("too-big");
  });

  it("does not count an ATTLIST default (resvg does not apply one), a declaration in a comment, or the predefined and numeric references", async () => {
    const big = "b".repeat(100_000);
    const head = `<!DOCTYPE svg [<!ELEMENT svg ANY><!ATTLIST rect fill CDATA "&a;"><!-- <!ENTITY z "${big}"> --><!ENTITY a "${big}">]>`;
    expect(typeof (await boundSvg(svg(`<rect/><text>&amp;&lt;&#65;&#x41;&z;</text>`, head)))).toBe("object");
  });

  it("a very deep chain of entities ends in a plain answer, not a crash", async () => {
    let decls = '<!ENTITY e0 "x">';
    for (let i = 1; i < 60000; i++) decls += `<!ENTITY e${i} "&e${i - 1};">`;
    const r = await boundSvg(svg("<text>&e59999;</text>", `<!DOCTYPE svg [${decls}]>`));
    expect(["unreadable", "object"]).toContain(typeof r === "string" ? r : "object");
  });
});

describe("rule 3: pictures inside the picture", () => {
  const open = async (b: Uint8Array) => typeof (await boundSvg(b)) === "object";

  it("one picture of exactly 50 million pixels passes; one pixel more is too big (halved from 100 million)", async () => {
    expect(MAX_SVG_PICTURE_PIXELS).toBe(50_000_000);
    expect(await open(pictures([10000, 5000]))).toBe(true);
    expect(await boundSvg(pictures([10001, 5000]))).toBe("too-big");
    expect(await boundSvg(pictures([10000, 10000]))).toBe("too-big");
  });

  it("the plain image viewer keeps its own bound of 100 million pixels (a picture opened on its own is not an SVG's picture)", () => {
    expect(MAX_PICTURE_PIXELS).toBe(100_000_000);
  });

  it.each([
    ["png", png(40000, 40000)],
    ["jpeg", jpeg(65535, 65535)],
    ["jpg", jpeg(65535, 65535)],
    ["gif", gif(65535, 65535)],
    ["webp", webp(16000, 16000)],
  ])("reads a %s header", async (mime, bytes) => {
    expect(await boundSvg(svg(image(mime, bytes)))).toBe("too-big");
  });

  it("the pictures together may have 100 million pixels, not one more", async () => {
    expect(MAX_ALL_PICTURE_PIXELS).toBe(100_000_000);
    expect(await open(pictures([10000, 5000], [10000, 5000]))).toBe(true);
    expect(await boundSvg(pictures([10000, 5000], [10000, 5000], [1, 1]))).toBe("too-big");
    expect(await boundSvg(pictures([7000, 5000], [7000, 5000], [7000, 5000]))).toBe("too-big");
  });

  it("reads percent-encoded pictures and pictures in CSS and in single quotes", async () => {
    const bytes = png(40000, 40000);
    const pct = [...bytes].map((c) => "%" + c.toString(16).padStart(2, "0")).join("");
    expect(await boundSvg(svg(`<image href="data:image/png,${pct}"/>`))).toBe("too-big");
    expect(await boundSvg(svg(`<style>.a{background:url(data:image/png;base64,${b64(bytes)})}</style>`))).toBe("too-big");
    expect(await boundSvg(svg(`<style>.a{background:url("data:image/png;base64,${b64(bytes)}")}</style>`))).toBe("too-big");
    expect(await boundSvg(svg(`<image href='data:image/png;base64,${b64(bytes)}'/>`))).toBe("too-big");
  });

  it("reads a base64 text that has line breaks and character references in it", async () => {
    const b = b64(png(40000, 40000)).replace(/(.{8})/g, "$1&#10;");
    expect(await boundSvg(svg(`<image href="data:image/png;base64,${b}"/>`))).toBe("too-big");
  });

  it("leaves bytes that are no picture to the drawing library, and refuses bytes that start like a picture and have no size", async () => {
    expect(await open(svg(`<image href="data:image/png;base64,AAAA"/><image href="data:image/gif,"/>`))).toBe(true);
    expect(await open(svg(`<image href="data:image/png;base64,!!!!"/>`))).toBe(true);
    expect(await boundSvg(svg(`<image href="data:image/jpeg;base64,/9j/"/>`))).toBe("unreadable");
  });

  it("reads a picture from its bytes, not from its MIME type (the library sniffs them), and ignores text that only looks like an address", async () => {
    expect(await boundSvg(svg(`<image href="data:image/bmp;base64,${b64(png(40000, 40000))}"/>`))).toBe("too-big");
    expect(await open(svg(`<text>data:image/png;base64,</text><text>data: a, b</text>`))).toBe(true);
  });

  it("counts a picture an entity holds once for each place that names it", async () => {
    const head = `<!DOCTYPE svg [<!ENTITY p "data:image/png;base64,${b64(png(10000, 5000))}">]>`;
    const use = (n: number) => svg(Array.from({ length: n }, () => '<image href="&p;"/>').join(""), head);
    expect(await open(use(2))).toBe(true);
    expect(await boundSvg(use(3))).toBe("too-big");
  });
});

describe("rule 4: pictures that are SVGs", () => {
  const nest = (inner: Uint8Array) => svg(`<image href="data:image/svg+xml;base64,${b64(inner)}"/>`);
  const chain = (levels: number) => {
    let b = svg("<rect/>");
    for (let i = 0; i < levels; i++) b = nest(b);
    return b;
  };

  it("runs the rules again inside: a big picture, an entity bomb and a gzip bomb in a nested SVG are all found", async () => {
    expect(await boundSvg(nest(pictures([10001, 10000])))).toBe("too-big");
    const bomb = svg(`<text>${"&a;".repeat(9000)}</text>`, `<!DOCTYPE svg [<!ENTITY a "${"a".repeat(1024)}">]>`);
    expect(await boundSvg(nest(bomb))).toBe("too-big");
    expect(await boundSvg(nest(svg("", '<!DOCTYPE svg [<!ENTITY % p "x">]>')))).toBe("unreadable");
    expect(await boundSvg(nest(gzipSync(Buffer.alloc(64 * 1024 * 1024, 0x20))))).toBe("too-big");
  });

  it(`allows ${MAX_NESTING} levels and refuses one more`, async () => {
    expect(typeof (await boundSvg(chain(MAX_NESTING)))).toBe("object");
    expect(await boundSvg(chain(MAX_NESTING + 1))).toBe("unreadable");
    expect(await boundSvg(chain(12))).toBe("unreadable");
  });

  it("the pictures of all the levels count together", async () => {
    const inside = (...sizes: Array<[number, number]>) => `<image href="data:image/svg+xml;base64,${b64(pictures(...sizes))}"/>`;
    expect(typeof (await boundSvg(svg(inside([10000, 5000]) + inside([10000, 5000]))))).toBe("object");
    expect(await boundSvg(svg(inside([10000, 5000]) + inside([10000, 5000]) + inside([1, 1])))).toBe("too-big");
    expect(await boundSvg(svg(image("png", png(10000, 5000)) + inside([10000, 5000]) + inside([1, 1])))).toBe("too-big");
  });

  it("the decoded nested bytes count toward the same SVG_MAX_BYTES", async () => {
    const three = (n: number) => gzipSync(enc(`<svg ${NS}>${pad(n)}</svg>`));
    const one = (g: Uint8Array) => `<image href="data:image/svg+xml;base64,${b64(g)}"/>`;
    const mib = 1024 * 1024;
    expect(typeof (await boundSvg(svg(one(three(3 * mib)))))).toBe("object");
    expect(await boundSvg(svg(one(three(3 * mib)) + one(three(3 * mib))))).toBe("too-big");
    expect(typeof (await boundSvg(svg(one(three(2 * mib)) + one(three(2 * mib)))))).toBe("object");
  });

  it("reads a percent-encoded SVG with character references, and says nothing of a plain one", async () => {
    const inner = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,${b64(png(40000, 40000))}"/></svg>`);
    expect(await boundSvg(svg(`<image href="data:image/svg+xml,${inner}"/>`))).toBe("too-big");
    const raw = `&lt;svg xmlns=&quot;http://www.w3.org/2000/svg&quot;&gt;&lt;image href=&quot;data:image/png;base64,${b64(png(40000, 40000))}&quot;/&gt;&lt;/svg&gt;`;
    expect(await boundSvg(svg(`<image href="data:image/svg+xml;utf8,${raw}"/>`))).toBe("too-big");
    expect(typeof (await boundSvg(svg(`<image href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E"/>`)))).toBe("object");
  });
});

describe("addresses written so that a plain look for `data:image/` misses them (each one measured to be drawn by resvg 2.6.2)", () => {
  const big = b64(png(40000, 40000));
  const D = `data:image/png;base64,${big}`;
  const withHref = (href: string, head = "") => svg(`<image width="1" height="1" href="${href}"/>`, head);
  const open = async (b: Uint8Array) => typeof (await boundSvg(b)) === "object";

  it.each([
    ["a character reference in `data`", `data&#58;image/png;base64,${big}`],
    ["a character reference for the first letter, in hex for the slash", `&#100;ata:image&#x2F;png;base64,${big}`],
    ["a character reference in the MIME type", `data:image&#47;png;base64,${big}`],
    ["a character reference in a word of the MIME type", `data:&#105;mage/png;base64,${big}`],
    ["a character reference in `base64`", `data:image/png;&#98;ase64,${big}`],
    ["a character reference for the semicolon", `data:image/png&#59;base64,${big}`],
    ["a character reference for the comma", `data:image/png;base64&#44;${big}`],
  ])("refuses %s", async (_name, href) => {
    // A reference inside `data:` is "unreadable" (no tool writes that); one elsewhere in the address is read as the character, and the picture is "too-big".
    expect(["unreadable", "too-big"]).toContain(await boundSvg(withHref(href)));
  });

  it("refuses a character reference inside `data:` as unreadable, before it looks at what the address holds", async () => {
    expect(await boundSvg(withHref(`data&#58;image/png;base64,${big}`))).toBe("unreadable");
    expect(await boundSvg(withHref(`&#100;ata:image&#x2F;png;base64,${big}`))).toBe("unreadable");
    expect(await boundSvg(withHref(`data&#58;image/png;base64,${b64(png(10, 10))}`))).toBe("unreadable");
  });

  it.each([
    ["no MIME type", `data:;base64,${big}`],
    ["application/octet-stream", `data:application/octet-stream;base64,${big}`],
    ["image/x-png", `data:image/x-png;base64,${big}`],
    ["text/plain", `data:text/plain;base64,${big}`],
    ["image/jpeg on PNG bytes", `data:image/jpeg;base64,${big}`],
    ["a made-up MIME type", `data:foo/bar;base64,${big}`],
    ["a newline before the comma", `data:image/png;base64\n,${big}`],
    ["a space before the comma", `data:image/png;base64 ,${big}`],
    ["a space before data", ` ${D}`],
    ["a newline before data", `\n${D}`],
    ["capital letters", `DATA:IMAGE/PNG;BASE64,${big}`],
  ])("reads the bytes whatever the MIME type or spacing: %s", async (_name, href) => {
    expect(await boundSvg(withHref(href))).toBe("too-big");
  });

  it("finds an address that an entity holds whole, in pieces, or that is split by the entity's own name", async () => {
    expect(await boundSvg(withHref("&u;", `<!DOCTYPE svg [<!ENTITY u "${D}">]>`))).toBe("too-big");
    expect(await boundSvg(withHref(`&p;${big}`, '<!DOCTYPE svg [<!ENTITY p "data:image/png;base64,">]>'))).toBe("too-big");
    expect(await boundSvg(withHref(`&a;ta:image/png;base64,${big}`, '<!DOCTYPE svg [<!ENTITY a "da">]>'))).toBe("too-big");
    expect(await boundSvg(withHref(`&a;&b;:image/png;base64,${big}`, '<!DOCTYPE svg [<!ENTITY b "ta"><!ENTITY a "da">]>'))).toBe("too-big");
  });

  it("an entity chain deeper than 20 is refused (the address at the bottom of it could not be read)", async () => {
    let decls = `<!ENTITY e0 "${D}">`;
    for (let i = 1; i < 30; i++) decls += `<!ENTITY e${i} "&e${i - 1};">`;
    expect(await boundSvg(withHref("&e29;", `<!DOCTYPE svg [${decls}]>`))).toBe("unreadable");
  });

  it("an entity value that writes `data:` with a character reference is refused", async () => {
    expect(await boundSvg(withHref("&u;", `<!DOCTYPE svg [<!ENTITY u "data&#58;image/png;base64,${big}">]>`))).toBe("unreadable");
  });

  it("opens an SVG inside from its bytes: no MIME type, text/plain, a made-up one, gzip under the SVG type or under none", async () => {
    const inner = svg(image("png", png(40000, 40000)));
    for (const mime of ["", "text/plain", "image/png", "foo/bar"]) expect(await boundSvg(withHref(`data:${mime};base64,${b64(inner)}`))).toBe("too-big");
    expect(await boundSvg(withHref(`data:image/svg+xml;base64,${b64(gzipSync(inner))}`))).toBe("too-big");
    expect(await boundSvg(withHref(`data:;base64,${b64(gzipSync(inner))}`))).toBe("too-big");
    expect(await boundSvg(withHref(`data:;base64,${b64(gzipSync(Buffer.alloc(64 * 1024 * 1024, 0x20)))}`))).toBe("too-big");
  });

  it("leaves alone what the library does not draw: CSS escapes; a literal tab or newline inside `data` is read as resvg's parser would (removed), looser than needed", async () => {
    // An XML attribute turns a literal tab or newline into a space, so the library draws nothing here; the bounds drop them anyway (a reference `&#9;` is dropped by the library), so these are refused (as too-big: both texts hold the word whole, so it is no hidden address).
    expect(await boundSvg(withHref(`da\tta:image/png;base64,${big}`))).toBe("too-big");
    expect(await boundSvg(withHref(`da\nta:image/png;base64,${big}`))).toBe("too-big");
    // The header names base64 but not at its end: the library does not read it as base64, we read it both ways (looser, never less).
    expect(await boundSvg(withHref(`data:image/png;base64%20,${big}`))).toBe("too-big");
    expect(await open(svg(`<style>image{href:url(\\64 ata:image/png;base64,${big})}</style>`))).toBe(true);
  });

  it("a flood of `data:` is answered fast, and a header too long to be real is refused", async () => {
    const t0 = Date.now();
    expect(await boundSvg(svg(`<text>${"data:".repeat(900_000)}</text>`))).toBe("unreadable");
    expect(await boundSvg(svg(`<text>${"data:,".repeat(500_000)}</text>`))).toBe("too-big");
    expect(await boundSvg(svg(`<text>${"data:".repeat(3)}${"a".repeat(2000)}</text>`))).toBe("unreadable");
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it("the same plain pictures as before still pass: a small picture in base64, with line breaks, in single quotes and in CSS", async () => {
    const small = b64(png(10, 10));
    expect(await open(svg(`<image href="data:image/png;base64,${small}"/><image href='data:image/png;base64,${small}'/><style>a{background:url("data:image/png;base64,${small}")}</style>`))).toBe(true);
    expect(await open(svg(`<image href="data:image/png;base64,${small.replace(/(.{8})/g, "$1&#10;")}"/>`))).toBe(true);
  });
});

describe("the edge files at the halved bounds (50 MP a picture, 100 MP together)", () => {
  const fixture = (n: string) => new Uint8Array(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../test/__fixtures__/belt", n)));
  it.each([
    "qa6-h25-png-exactly-100000000px-allowed-edge.svg", // was the allowed edge at 100 MP; now one picture over the bound
    "qa6-h26-two-png-99MP-198MP-allowed.svg", // was allowed at 198 MP together; now over both bounds
  ])("%s is now refused", async (n) => {
    expect(await boundSvg(fixture(n))).toBe("too-big");
  });
  it.each(["b21-png-exactly-50000000px-allowed-edge.svg", "b21-two-png-49.9MP-allowed.svg", "b21-two-png-exactly-50MP-100MP-allowed-edge.svg"])("%s is allowed", async (n) => {
    expect(typeof (await boundSvg(fixture(n)))).toBe("object");
  });
});
