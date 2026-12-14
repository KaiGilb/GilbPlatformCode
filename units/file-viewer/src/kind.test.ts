import { describe, expect, it } from "vitest";
import { AUTO_OPEN_BYTES, imageMime, MAX_VIEW_BYTES, SHOWN_NOW, viewKind } from "./kind";

const TABLE: Array<[string, string, ReturnType<typeof viewKind>]> = [
  ["notes.txt", "text/plain", "text"],
  ["NOTES.TXT", "", "text"],
  ["data.csv", "text/csv", "text"],
  ["data.CSV", "application/octet-stream", "text"],
  ["conf.json", "application/json", "text"],
  ["feed.xml", "application/xml", "text"],
  ["script.ts", "video/mp2t", "text"],
  ["page.html", "text/html", "text"],
  ["cal.ics", "", "text"],
  ["noext", "text/plain", "text"],
  ["noext", "application/json", "text"],
  ["README.md", "text/markdown", "markdown"],
  ["README.MARKDOWN", "", "markdown"],
  ["note", "text/markdown", "markdown"],
  ["a.png", "image/png", "image"],
  ["a.JPG", "", "image"],
  ["a.jpeg", "image/jpeg", "image"],
  ["a.jfif", "", "image"],
  ["a.gif", "image/gif", "image"],
  ["a.webp", "image/webp", "image"],
  ["a.bmp", "", "image"],
  ["a.svg", "image/svg+xml", "svg"],
  ["a.SVG", "", "svg"],
  ["a.svgz", "application/gzip", "svg"],
  ["A.SVGZ", "", "svg"],
  ["picture", "image/svg+xml", "svg"],
  ["a.svg", "text/html", "svg"],
  ["a.avif", "", "image"],
  ["IMG_0001.HEIC", "", "image"],
  ["a.heif", "", "image"],
  ["a.hif", "", "image"],
  ["photo", "image/heic", "image"],
  ["photo", "image/heif", "image"],
  ["a.ico", "", "image"],
  ["photo", "image/png", "image"],
  ["a.tiff", "image/tiff", null],
  ["a.heic", "image/heic", "image"],
  ["doc.rtf", "text/rtf", null],
  ["doc.pdf", "application/pdf", "pdf"],
  ["doc.docx", "", "word"],
  ["sheet.xlsx", "", "excel"],
  ["sheet.xlsm", "", "excel"],
  ["sheet.xltx", "", "excel"],
  ["deck.pptx", "", "powerpoint"],
  ["show.ppsx", "", "powerpoint"],
  ["tpl.potx", "", "powerpoint"],
  ["old.xls", "application/vnd.ms-excel", null],
  ["old.ppt", "application/vnd.ms-powerpoint", null],
  ["archive.zip", "application/zip", null],
  ["old.doc", "application/msword", null],
];

describe("viewKind", () => {
  it.each(TABLE)("%s (%s) is %s", (name, media, want) => {
    expect(viewKind(name, media)).toBe(want);
  });
  it("shows text, markdown, image, svg, pdf, word, excel and powerpoint for now", () => {
    expect([...SHOWN_NOW].sort()).toEqual(["excel", "image", "markdown", "pdf", "powerpoint", "svg", "text", "word"]);
  });
  it("holds the size limits", () => {
    expect(MAX_VIEW_BYTES).toBe(50 * 1024 * 1024);
    expect(AUTO_OPEN_BYTES).toBe(10 * 1024 * 1024);
  });
  it("takes the picture MIME from our table, not from the claim", () => {
    // An SVG is never an <img> picture: it has no MIME of ours, because it goes to the frame as bytes.
    expect(imageMime("a.svg", "text/html")).toBeNull();
    expect(imageMime("photo", "image/svg+xml")).toBeNull();
    expect(imageMime("a.jpg", "")).toBe("image/jpeg");
    expect(imageMime("photo", "image/webp")).toBe("image/webp");
    expect(imageMime("a.tiff", "image/tiff")).toBeNull();
    expect(imageMime("IMG_1.HEIC", "")).toBe("image/heic");
    expect(imageMime("a.heif", "")).toBe("image/heif");
    expect(imageMime("photo", "image/heic")).toBe("image/heic");
  });
});
