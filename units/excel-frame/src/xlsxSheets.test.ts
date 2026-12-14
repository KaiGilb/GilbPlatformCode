// @vitest-environment node
import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { BLANK_SHEET, blankSheetParts, countTags, listSheets, MIN_SCAN_BYTES, oversizeSheetParts } from "./xlsxSheets";

const book = (sheets: Array<[string, string, string?]>) =>
  `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
    .map(([name, rid, state]) => `<sheet name="${name}" sheetId="1"${state ? ` state="${state}"` : ""} r:id="${rid}"/>`)
    .join("")}</sheets></workbook>`;
const rels = (items: Array<[string, string]>) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, t]) => `<Relationship Id="${id}" Type="x/worksheet" Target="${t}"/>`).join("")}</Relationships>`;
const sheetXml = (cells: number, rows = 1) => `<worksheet><sheetData>${"<row>" + "<c/>".repeat(Math.ceil(cells / rows))}${"</row>"}${"<row/>".repeat(rows - 1)}</sheetData></worksheet>`;

function workbook(parts: Record<string, string>, sheets: Array<[string, string, string?]>, targets: Array<[string, string]>): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(book(sheets)),
    "xl/_rels/workbook.xml.rels": strToU8(rels(targets)),
    ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])),
  });
}

describe("listSheets", () => {
  it("lists the sheets in order with their parts, and marks hidden and very hidden ones", () => {
    const z = workbook({}, [["One", "rId1"], ["Two & Three", "rId2", "hidden"], ["Four", "rId3", "veryHidden"], ["Five", "rId4"]], [["rId1", "worksheets/sheet1.xml"], ["rId2", "/xl/worksheets/sheet2.xml"], ["rId3", "worksheets/sheet3.xml"], ["rId4", "./worksheets/sheet4.xml"]]);
    expect(listSheets(z)).toEqual([
      { name: "One", hidden: false, part: "xl/worksheets/sheet1.xml" },
      { name: "Two & Three", hidden: true, part: "xl/worksheets/sheet2.xml" },
      { name: "Four", hidden: true, part: "xl/worksheets/sheet3.xml" },
      { name: "Five", hidden: false, part: "xl/worksheets/sheet4.xml" },
    ]);
  });
  it("gives an empty list for something that is not a workbook", () => {
    expect(listSheets(new Uint8Array([1, 2, 3]))).toEqual([]);
    expect(listSheets(zipSync({ "a.txt": strToU8("x") }))).toEqual([]);
  });
});

describe("countTags", () => {
  it("counts row and c tags, with or without a prefix, and not other tags that start with c or r", () => {
    const count = { rows: 0, cells: 0 };
    countTags(strToU8('<row r="1"><c r="A1"><v>1</v></c><x:c r="B1"/><cols><col/></cols><x:row><c>' + "</c></x:row></row><rowBreaks/>"), count, true);
    expect(count).toEqual({ rows: 2, cells: 3 });
  });
  it("leaves a tag that may be cut by the end of the chunk for the next call", () => {
    const count = { rows: 0, cells: 0 };
    const text = "<c/>".repeat(10) + "<c r=";
    const used = countTags(strToU8(text), count, false);
    expect(used).toBeLessThan(text.length);
    const rest = strToU8(text).slice(used);
    const joined = new Uint8Array(rest.length + 8);
    joined.set(rest);
    joined.set(strToU8('"A1"/> '), rest.length);
    countTags(joined, count, true);
    expect(count.cells).toBe(11);
  });
});

describe("oversizeSheetParts", () => {
  const limits = { maxRows: 1_048_576, maxCells: 2_000_000 };
  it("finds a sheet with more cells than the limit and leaves the others", () => {
    const big = sheetXml(2_000_001);
    expect(big.length).toBeGreaterThan(MIN_SCAN_BYTES);
    const z = workbook({ "xl/worksheets/sheet1.xml": sheetXml(10), "xl/worksheets/sheet2.xml": big, "xl/worksheets/sheet3.xml": sheetXml(1_999_999) }, [["A", "rId1"], ["B", "rId2"], ["C", "rId3"]], [["rId1", "worksheets/sheet1.xml"], ["rId2", "worksheets/sheet2.xml"], ["rId3", "worksheets/sheet3.xml"]]);
    expect([...oversizeSheetParts(z, limits)]).toEqual(["xl/worksheets/sheet2.xml"]);
  });
  it("finds a sheet with more rows than the limit", () => {
    const rows = `<worksheet><sheetData>${"<row/>".repeat(1_100_000)}</sheetData></worksheet>`;
    const z = workbook({ "xl/worksheets/sheet1.xml": rows }, [["A", "rId1"]], [["rId1", "worksheets/sheet1.xml"]]);
    expect([...oversizeSheetParts(z, limits)]).toEqual(["xl/worksheets/sheet1.xml"]);
  });
  it("does not read a small sheet at all (it cannot hold that many cells)", () => {
    const z = workbook({ "xl/worksheets/sheet1.xml": sheetXml(100) }, [["A", "rId1"]], [["rId1", "worksheets/sheet1.xml"]]);
    expect(oversizeSheetParts(z, { maxRows: 1, maxCells: 1 }).size).toBe(0);
  });
  it("gives nothing for bytes that are not a zip", () => {
    expect(oversizeSheetParts(new Uint8Array(5000).fill(7), limits).size).toBe(0);
  });
});

describe("blankSheetParts", () => {
  it("replaces the named sheet by an empty sheet and keeps every other part", () => {
    const z = workbook({ "xl/worksheets/sheet1.xml": sheetXml(5), "xl/worksheets/sheet2.xml": sheetXml(2_000_001) }, [["A", "rId1"], ["B", "rId2"]], [["rId1", "worksheets/sheet1.xml"], ["rId2", "worksheets/sheet2.xml"]]);
    const out = blankSheetParts(z, ["xl/worksheets/sheet2.xml"]);
    expect(out).not.toBeNull();
    expect(out!.byteLength).toBeLessThan(z.length + 100_000);
    const again = listSheets(new Uint8Array(out!));
    expect(again.map((s) => s.name)).toEqual(["A", "B"]);
    // The blank part reads as an empty sheet, the other as it was.
    const files = unzipSync(new Uint8Array(out!));
    expect(new TextDecoder().decode(files["xl/worksheets/sheet2.xml"])).toBe(BLANK_SHEET);
    expect(new TextDecoder().decode(files["xl/worksheets/sheet1.xml"])).toBe(sheetXml(5));
  });
  it("gives null for bytes it cannot read", () => {
    expect(blankSheetParts(new Uint8Array([1, 2, 3]), ["x"])).toBeNull();
  });
});
