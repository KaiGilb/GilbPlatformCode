// The made-up sample files are what the script says they are: real file formats, the sizes the list holds, nothing with a real name in it.
import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { sampleBytes, sampleRows } from "./helpers";

const text = (name: string) => strFromU8(sampleBytes(name));
const entries = (name: string) => Object.keys(unzipSync(sampleBytes(name)));

describe("samples", () => {
  it("the list holds eight files and each size is the file's size", () => {
    const rows = sampleRows();
    expect(rows.map((r) => r.name)).toEqual(["hello.txt", "notes.md", "shapes.svg", "photo.png", "report.pdf", "letter.docx", "budget.xlsx", "slides.pptx"]);
    for (const r of rows) expect(sampleBytes(r.name).byteLength, r.name).toBe(r.byteSize);
  });
  it("photo.png has the PNG signature and a 240 x 150 header", () => {
    const b = sampleBytes("photo.png");
    expect([...b.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const v = new DataView(b.buffer, b.byteOffset);
    expect([v.getUint32(16), v.getUint32(20)]).toEqual([240, 150]);
  });
  it("report.pdf is a PDF whose xref offsets point at its objects", () => {
    const pdf = text("report.pdf");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    const xrefAt = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xrefAt, xrefAt + 4)).toBe("xref");
    const offsets = [...pdf.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    expect(pdf).toContain("(Sample report: one made-up line.)");
  });
  it("the three Office files are zips holding their main part", () => {
    expect(entries("letter.docx")).toContain("word/document.xml");
    expect(entries("budget.xlsx")).toContain("xl/worksheets/sheet1.xml");
    expect(entries("slides.pptx")).toContain("ppt/slides/slide1.xml");
    expect(text("hello.txt")).toContain("made up");
  });
  it("budget.xlsx holds three numbers and slides.pptx one title", () => {
    const sheet = strFromU8(unzipSync(sampleBytes("budget.xlsx"))["xl/worksheets/sheet1.xml"]!);
    expect([...sheet.matchAll(/<v>(\d+)<\/v>/g)].map((m) => m[1])).toEqual(["10", "20", "30"]);
    expect(strFromU8(unzipSync(sampleBytes("slides.pptx"))["ppt/slides/slide1.xml"]!)).toContain("A made-up slide title");
  });
  it("notes.md has front matter, a heading, a table and a link", () => {
    const md = text("notes.md");
    expect(md.startsWith("---\n")).toBe(true);
    expect(md).toMatch(/^# Sample notes$/m);
    expect(md).toContain("| Part | Count |");
    expect(md).toContain("](https://example.test/page)");
  });
  it("shapes.svg is an SVG with no outside reference", () => {
    const svg = text("shapes.svg");
    expect(svg).toContain("<svg");
    expect(svg).not.toMatch(/href=|url\(|<image|<script/);
  });
});
