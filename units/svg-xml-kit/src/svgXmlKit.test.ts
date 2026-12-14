import { describe, expect, it } from "vitest";
import * as kit from "./index";
import {
  checkEntities, countDataUrls, DEFAULT_SIZE, dataUrlsIn, decodeUrl, dropUrlWhitespace, fitSize, fromBase64, fromPercent,
  HEAD_CHARS, looksLikeSvg, MAX_ENTITY_EXPANSION, MAX_HEADER_CHARS, MAX_PIXELS, modesOf, overCap, SVG_MAX_BYTES, unescapeXml,
} from "./index";

const bytes = (...n: number[]) => Uint8Array.from(n);
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);

describe("the package entry", () => {
  it("exports every function and constant of the three files, and nothing else", () => {
    expect(Object.keys(kit).sort()).toEqual([
      "DEFAULT_SIZE", "HEAD_CHARS", "MAX_ENTITY_EXPANSION", "MAX_HEADER_CHARS", "MAX_PIXELS", "SVG_MAX_BYTES",
      "checkEntities", "countDataUrls", "dataUrlsIn", "decodeUrl", "dropUrlWhitespace", "fitSize", "fromBase64", "fromPercent",
      "looksLikeSvg", "modesOf", "overCap", "unescapeXml",
    ]);
  });
});

describe("the constants", () => {
  it("hold the app's numbers", () => {
    expect(SVG_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(MAX_PIXELS).toBe(16_000_000);
    expect(DEFAULT_SIZE).toEqual({ width: 300, height: 150 });
    expect(HEAD_CHARS).toBe(4096);
    expect(MAX_HEADER_CHARS).toBe(1024);
    expect(MAX_ENTITY_EXPANSION).toBe(8 * 1024 * 1024);
  });
  it("a picture of no size is drawn at the default size, fitted to the box", () => {
    const s = fitSize(NaN, NaN, { width: 600, height: 300, dpr: 1, zoom: 1 });
    expect(s).toEqual({ width: 600, height: 300, cssWidth: 600, cssHeight: 300 });
  });
  it("overCap is true one pixel over MAX_PIXELS and false at it", () => {
    expect(overCap(4000, 4000)).toBe(false);
    expect(overCap(16_000_001, 1)).toBe(true);
    expect(overCap(16_000_000, 1)).toBe(false);
  });
});

describe("dataUrlsIn", () => {
  it("finds an address in a double-quoted attribute and stops at the closing quote", () => {
    expect(dataUrlsIn(`<image href="data:image/png;base64,QUJD"/>`)).toEqual({ urls: [{ header: "image/png;base64", payload: "QUJD" }], hostile: false });
  });
  it("finds one in single quotes and one in url( ), whatever the case of data:", () => {
    const r = dataUrlsIn(`<a href='DATA:text/plain,abc'/><b style="fill:url( Data:image/svg+xml,%3Csvg%3E )"/>`);
    expect(r.hostile).toBe(false);
    expect(r.urls).toEqual([
      { header: "text/plain", payload: "abc" },
      { header: "image/svg+xml", payload: "%3Csvg%3E " },
    ]);
  });
  it("an address with no quote before it ends at the first delimiter (white space, quote, bracket)", () => {
    expect(dataUrlsIn("x data:text/plain,abc def").urls).toEqual([{ header: "text/plain", payload: "abc" }]);
    expect(dataUrlsIn("data:,abc<tag").urls).toEqual([{ header: "", payload: "abc" }]);
  });
  it("an address with no end quote runs to the end of the text", () => {
    expect(dataUrlsIn(`"data:text/plain,abc`).urls).toEqual([{ header: "text/plain", payload: "abc" }]);
  });
  it("lists every address in the order they stand", () => {
    const r = dataUrlsIn(`"data:a,1" "data:b,2" "data:c,3"`);
    expect(r.urls.map((u) => u.payload)).toEqual(["1", "2", "3"]);
  });
  it("a data: whose header meets a quote or bracket before a comma is not an address", () => {
    expect(dataUrlsIn(`"data:image/png"`)).toEqual({ urls: [], hostile: false });
    expect(dataUrlsIn("data:x(y,z")).toEqual({ urls: [], hostile: false });
    expect(dataUrlsIn("no address here")).toEqual({ urls: [], hostile: false });
  });
  it("a header longer than MAX_HEADER_CHARS is hostile, and one just under that length with a comma is read", () => {
    expect(dataUrlsIn(`"data:${"x".repeat(MAX_HEADER_CHARS + 1)},a"`).hostile).toBe(true);
    const ok = dataUrlsIn(`"data:${"x".repeat(MAX_HEADER_CHARS - 1)},a"`);
    expect(ok.hostile).toBe(false);
    expect(ok.urls).toHaveLength(1);
    expect(ok.urls[0]!.header).toHaveLength(MAX_HEADER_CHARS - 1);
  });
  it("a flood of data: with no comma stays quick and is not an address", () => {
    const t0 = Date.now();
    const r = dataUrlsIn("data:x ".repeat(100_000));
    expect(r.urls).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});

describe("fromBase64", () => {
  it("decodes plain base64", () => expect(text(fromBase64("QUJD"))).toBe("ABC"));
  it("reads URL-safe letters", () => expect(Array.from(fromBase64("-_8")!)).toEqual([0xfb, 0xff]));
  it("drops everything that is not a base64 letter, wherever it stands (spaces, line ends, =)", () => {
    expect(text(fromBase64("QU JD\r\n"))).toBe("ABC");
    expect(text(fromBase64("Q=UJD"))).toBe("ABC");
    expect(text(fromBase64("QUJD===="))).toBe("ABC");
  });
  it("turns percent-escapes into characters first, as resvg does", () => {
    expect(text(fromBase64("%51UJD"))).toBe("ABC");
    expect(text(fromBase64("QU%4aD"))).toBe("ABC");
  });
  it("drops a last single character that cannot make a byte", () => expect(text(fromBase64("QUJDQ"))).toBe("ABC"));
  it("gives an empty array for text with no base64 letter", () => expect(fromBase64("!!!")).toEqual(new Uint8Array(0)));
  it("never gives null, whatever the text (the null of its comment is not reachable)", () => {
    for (const s of ["", "A", "====", "%00", "%", "éé", "QUJDQ", "a-b_c", "\u{1F600}", "%zz", "Q".repeat(4097)]) expect(fromBase64(s), s).not.toBeNull();
  });
});

describe("unescapeXml", () => {
  it("turns the five named references and the number references into characters", () => {
    expect(unescapeXml("&lt;&gt;&amp;&quot;&apos;")).toBe(`<>&"'`);
    expect(unescapeXml("data&#58;x&#x3A;y&#x3a;z")).toBe("data:x:y:z");
    expect(unescapeXml("&#128512;")).toBe("\u{1F600}");
  });
  it("leaves a reference that names no character, or is not one, as it is", () => {
    expect(unescapeXml("&#x10FFFF;&#1114111;")).toBe("\u{10FFFF}\u{10FFFF}");
    expect(unescapeXml("&#1114112;")).toBe("&#1114112;");
    expect(unescapeXml("&#x110000;")).toBe("&#x110000;");
    expect(unescapeXml("&nbsp; &amp")).toBe("&nbsp; &amp");
  });
  it("turns one level only", () => expect(unescapeXml("&amp;lt;")).toBe("&lt;"));
});

describe("dropUrlWhitespace and countDataUrls", () => {
  it("removes every tab, line feed and carriage return, and keeps spaces", () => {
    expect(dropUrlWhitespace("da\nta:\timage\r\n/png, x")).toBe("data:image/png, x");
    expect(dropUrlWhitespace("")).toBe("");
  });
  it("counts data: in any case", () => {
    expect(countDataUrls("data: DATA: Data: dat a:")).toBe(3);
    expect(countDataUrls("nothing")).toBe(0);
    expect(countDataUrls("data:data:")).toBe(2);
  });
});

describe("fromPercent", () => {
  it("reads %XX as a byte and any other ASCII character as itself", () => {
    expect(Array.from(fromPercent("%41%42c"))).toEqual([0x41, 0x42, 0x63]);
    expect(Array.from(fromPercent("%ff%00"))).toEqual([0xff, 0x00]);
  });
  it("keeps a % that is not followed by two hex digits", () => {
    expect(text(fromPercent("%zz%4"))).toBe("%zz%4");
  });
  it("writes other characters as UTF-8, a character outside the basic plane as 4 bytes", () => {
    expect(Array.from(fromPercent("é"))).toEqual([0xc3, 0xa9]);
    expect(Array.from(fromPercent("\u{1F600}"))).toEqual([0xf0, 0x9f, 0x98, 0x80]);
  });
  it("is empty for the empty text", () => expect(fromPercent("")).toEqual(new Uint8Array(0)));
});

describe("modesOf and decodeUrl", () => {
  const u = (header: string, payload = "") => ({ header, payload });
  it("base64 at the end of the header after a semicolon means base64 only (white space around it allowed, any case)", () => {
    expect(modesOf(u("image/png;base64"))).toEqual(["base64"]);
    expect(modesOf(u("image/png; BASE64 "))).toEqual(["base64"]);
  });
  it("the word anywhere else means both ways, percent first", () => {
    expect(modesOf(u("image/png;base64;charset=x"))).toEqual(["percent", "base64"]);
    expect(modesOf(u("base64"))).toEqual(["percent", "base64"]);
  });
  it("no base64 means percent only", () => {
    expect(modesOf(u("image/svg+xml"))).toEqual(["percent"]);
    expect(modesOf(u(""))).toEqual(["percent"]);
  });
  it("decodeUrl reads the whole payload, or its first chars characters", () => {
    expect(text(decodeUrl(u("", "QUJDREVG"), "base64"))).toBe("ABCDEF");
    expect(text(decodeUrl(u("", "QUJDREVG"), "base64", 4))).toBe("ABC");
    expect(text(decodeUrl(u("", "QUJDREVG"), "base64", 8))).toBe("ABCDEF");
    expect(text(decodeUrl(u("", "%41%42%43"), "percent"))).toBe("ABC");
    expect(text(decodeUrl(u("", "%41%42%43"), "percent", 3))).toBe("A");
  });
});

describe("looksLikeSvg", () => {
  it("is true for gzip and for text that starts with <", () => {
    expect(looksLikeSvg(bytes(0x1f, 0x8b, 0x08))).toBe(true);
    expect(looksLikeSvg(new TextEncoder().encode("<svg/>"))).toBe(true);
  });
  it("skips a byte-order mark and white space (space, tab, line feed, carriage return) first", () => {
    expect(looksLikeSvg(bytes(0xef, 0xbb, 0xbf, 0x3c))).toBe(true);
    expect(looksLikeSvg(bytes(0x20, 0x09, 0x0a, 0x0d, 0x3c))).toBe(true);
    expect(looksLikeSvg(bytes(0xef, 0xbb, 0xbf, 0x20, 0x3c))).toBe(true);
  });
  it("is false for other bytes, for a < after other text, for one byte of gzip and for nothing", () => {
    expect(looksLikeSvg(bytes(0x89, 0x50, 0x4e, 0x47))).toBe(false);
    expect(looksLikeSvg(new TextEncoder().encode("x<svg/>"))).toBe(false);
    expect(looksLikeSvg(bytes(0x1f))).toBe(false);
    expect(looksLikeSvg(bytes(0x20, 0x20))).toBe(false);
    expect(looksLikeSvg(new Uint8Array(0))).toBe(false);
  });
});

describe("checkEntities", () => {
  const doc = (subset: string, body: string) => `<?xml version="1.0"?>\n<!DOCTYPE svg [${subset}]>${body}`;
  it("a document with no DOCTYPE, or a DOCTYPE with no internal subset, comes back as it is", () => {
    expect(checkEntities("<svg/>")).toEqual({ text: "<svg/>" });
    const t = `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg/>`;
    expect(checkEntities(t)).toEqual({ text: t });
  });
  it("a subset with no entity comes back whole, DOCTYPE and all", () => {
    const t = doc(`<!ELEMENT svg ANY>`, "<svg/>");
    expect(checkEntities(t)).toEqual({ text: t });
  });
  it("plain internal entities are expanded and the DOCTYPE is left out", () => {
    const r = checkEntities(doc(`<!ENTITY a "hello"><!ENTITY b 'wor&a;ld'>`, "<svg>&a; &b; &amp; &x;</svg>"));
    expect(r).toEqual({ text: "<svg>hello worhellold &amp; &x;</svg>" });
  });
  it("a byte-order mark, white space, a processing instruction and comments may come before the DOCTYPE", () => {
    const t = `﻿  <?xml version="1.0"?><!-- c --> <!DOCTYPE svg [<!ENTITY a "x">]><svg>&a;</svg>`;
    expect(checkEntities(t)).toEqual({ text: "<svg>x</svg>" });
  });
  it("comments, processing instructions, ELEMENT, ATTLIST and NOTATION in the subset are skipped; an ATTLIST default is not counted", () => {
    const subset = `<!-- a > b --><?pi x?><!ELEMENT svg ANY><!ATTLIST svg q CDATA "&big;"><!NOTATION n SYSTEM "x"><!ENTITY big "${"y".repeat(100)}">`;
    expect(checkEntities(doc(subset, "<svg/>"), 10)).toEqual({ text: "<svg/>" });
  });
  it("a parameter entity, an external entity and a damaged declaration are refused as unreadable", () => {
    expect(checkEntities(doc(`<!ENTITY % p "x">`, "<svg/>"))).toEqual({ error: "unreadable" });
    expect(checkEntities(doc(`<!ENTITY a SYSTEM "file:///etc/passwd">`, "<svg>&a;</svg>"))).toEqual({ error: "unreadable" });
    expect(checkEntities(`<!DOCTYPE svg [<!ENTITY a "x"`)).toEqual({ error: "unreadable" });
    expect(checkEntities(`<!DOCTYPE svg [<!ENTITY a "x">`)).toEqual({ error: "unreadable" });
    expect(checkEntities(`<!DOCTYPE svg`)).toEqual({ error: "unreadable" });
  });
  it("entities that refer to each other in a circle are unreadable", () => {
    expect(checkEntities(doc(`<!ENTITY a "&b;"><!ENTITY b "&a;">`, "<svg>&a;</svg>"))).toEqual({ error: "unreadable" });
    expect(checkEntities(doc(`<!ENTITY a "&a;">`, "<svg/>"))).toEqual({ error: "unreadable" });
  });
  it("a chain of 21 entities (the last reference nested 21 deep) is unreadable, a chain of 20 is expanded", () => {
    const chain = (n: number) => Array.from({ length: n }, (_, i) => `<!ENTITY e${i} "${i === 0 ? "x" : `&e${i - 1};`}">`).join("");
    expect(checkEntities(doc(chain(21), "<svg>&e20;</svg>"))).toEqual({ error: "unreadable" });
    expect(checkEntities(doc(chain(20), "<svg>&e19;</svg>"))).toEqual({ text: "<svg>x</svg>" });
  });
  it("a billion-laughs document is too big at the default limit", () => {
    const lol = Array.from({ length: 9 }, (_, i) => `<!ENTITY l${i} "${i === 0 ? "lol" : `&l${i - 1};`.repeat(10)}">`).join("");
    expect(checkEntities(doc(lol, "<svg>&l8;</svg>"))).toEqual({ error: "too-big" });
  });
  it("the limit is on references times expanded length: equal to it is allowed, one over is too big", () => {
    const t = doc(`<!ENTITY a "xxxx">`, "<svg>&a;&a;</svg>");
    expect(checkEntities(t, 8)).toEqual({ text: "<svg>xxxxxxxx</svg>" });
    expect(checkEntities(t, 7)).toEqual({ error: "too-big" });
    const three = doc(`<!ENTITY a "xxxx">`, "<svg>&a;&a;&a;</svg>");
    expect(checkEntities(three, 8)).toEqual({ error: "too-big" });
    expect(checkEntities(three, 12)).toEqual({ text: "<svg>xxxxxxxxxxxx</svg>" });
  });
  it("a reference to an entity that is not declared counts as nothing and stays", () => {
    expect(checkEntities(doc(`<!ENTITY a "x">`, "<svg>&nope;&a;</svg>"), 1)).toEqual({ text: "<svg>&nope;x</svg>" });
  });
});
