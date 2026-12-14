// Makes every sample file of `public/samples/` from nothing: made-up content, no real name and no real document. Run `npm run samples`.
// The same bytes come out every time (a fixed time in each zip), so a changed file in a diff is a changed script.
// Needs `npm ci` first (it uses fflate for the zips and the PNG's deflate).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zlibSync, zipSync } from "fflate";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "samples");
mkdirSync(out, { recursive: true });
const WHEN = new Date("2026-01-01T00:00:00Z");
const rows = [];

function put(name, mediaType, bytes) {
  const data = typeof bytes === "string" ? strToU8(bytes) : bytes;
  writeFileSync(join(out, name), data);
  rows.push({ name, mediaType, byteSize: data.byteLength });
}
const zip = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [strToU8(v), { mtime: WHEN, level: 6 }]])), { mtime: WHEN });
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// hello.txt
put("hello.txt", "text/plain", "Hello from the file viewer example.\nThis text was made up for the sample: a line, a second line, and a third.\n");

// notes.md: front matter, headings, a table, a link
put(
  "notes.md",
  "text/markdown",
  `---
title: Sample notes
author: Ann Example
---

# Sample notes

These notes were made up for the file viewer example.

## A list

- First item
- Second item with **bold** and *italic* words
- Third item

## A table

| Part | Count |
| --- | --- |
| Apples | 3 |
| Pears | 5 |

## A link

Read [the example page](https://example.test/page) for nothing in particular.
`,
);

// shapes.svg: no text-free drawing is enough; a few shapes and one line of text
put(
  "shapes.svg",
  "image/svg+xml",
  `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">
  <rect width="320" height="200" fill="#f4efe4"/>
  <circle cx="90" cy="100" r="60" fill="#2f5d8a"/>
  <rect x="170" y="50" width="110" height="100" rx="12" fill="#c8553d"/>
  <path d="M20 180 L300 180" stroke="#26231f" stroke-width="4"/>
  <text x="160" y="30" font-family="Liberation Sans, sans-serif" font-size="18" text-anchor="middle" fill="#26231f">Shapes</text>
</svg>
`,
);

// photo.png: 240 x 150 truecolor, bands of colour and a diagonal, made up
{
  const W = 240;
  const H = 150;
  const raw = new Uint8Array((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0; // filter: none
    for (let x = 0; x < W; x++) {
      const i = y * (W * 3 + 1) + 1 + x * 3;
      const band = Math.floor(x / 40);
      const base = [[209, 73, 91], [237, 174, 73], [0, 121, 140], [48, 99, 142], [102, 161, 130], [90, 70, 120]][band];
      const shade = 0.55 + 0.45 * (y / H);
      const diag = Math.abs(x * 0.625 - y) < 3;
      raw[i] = diag ? 255 : Math.round(base[0] * shade);
      raw[i + 1] = diag ? 255 : Math.round(base[1] * shade);
      raw[i + 2] = diag ? 255 : Math.round(base[2] * shade);
    }
  }
  const table = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const b of bytes) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const u32 = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const chunk = (type, data) => {
    const t = strToU8(type);
    const body = new Uint8Array(t.length + data.length);
    body.set(t, 0);
    body.set(data, t.length);
    return [u32(data.length), body, u32(crc(body))];
  };
  const ihdr = new Uint8Array([...u32(W), ...u32(H), 8, 2, 0, 0, 0]);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...chunk("IHDR", ihdr), ...chunk("IDAT", zlibSync(raw)), ...chunk("IEND", new Uint8Array())];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    png.set(p, at);
    at += p.length;
  }
  put("photo.png", "image/png", png);
}

// report.pdf: a minimal valid PDF, one page, one line of text, hand-built with the offsets counted
{
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null, // the content stream, below
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = "BT /F1 18 Tf 30 100 Td (Sample report: one made-up line.) Tj ET";
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  put("report.pdf", "application/pdf", pdf);
}

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";

// letter.docx: one paragraph
put(
  "letter.docx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  zip({
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/document.xml": `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Dear Ben, this letter was made up for the file viewer example.</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  }),
);

// budget.xlsx: one sheet, three numbers
put(
  "budget.xlsx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip({
    "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:A3"/><sheetData><row r="1"><c r="A1"><v>10</v></c></row><row r="2"><c r="A2"><v>20</v></c></row><row r="3"><c r="A3"><v>30</v></c></row></sheetData></worksheet>`,
  }),
);

// slides.pptx: one slide with a title (a slide needs its layout, master and theme)
{
  const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
  const CT = "application/vnd.openxmlformats-officedocument.presentationml";
  const emptyTree = `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>`;
  put(
    "slides.pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    zip({
      "[Content_Types].xml": `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="${CT}.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="${CT}.slide+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${CT}.slideLayout+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${CT}.slideMaster+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`,
      "_rels/.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
      "ppt/presentation.xml": `${XML}<p:presentation xmlns:a="${A}" xmlns:r="${OFFICE}" xmlns:p="${P}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
      "ppt/_rels/presentation.xml.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="${OFFICE}/slide" Target="slides/slide1.xml"/></Relationships>`,
      "ppt/slides/slide1.xml": `${XML}<p:sld xmlns:a="${A}" xmlns:r="${OFFICE}" xmlns:p="${P}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1771650"/><a:ext cx="7772400" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="4000"/><a:t>A made-up slide title</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
      "ppt/slides/_rels/slide1.xml.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
      "ppt/slideLayouts/slideLayout1.xml": `${XML}<p:sldLayout xmlns:a="${A}" xmlns:r="${OFFICE}" xmlns:p="${P}" type="blank">${emptyTree}</p:sldLayout>`,
      "ppt/slideLayouts/_rels/slideLayout1.xml.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
      "ppt/slideMasters/slideMaster1.xml": `${XML}<p:sldMaster xmlns:a="${A}" xmlns:r="${OFFICE}" xmlns:p="${P}">${emptyTree}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
      "ppt/slideMasters/_rels/slideMaster1.xml.rels": `${XML}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${OFFICE}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${OFFICE}/theme" Target="../theme/theme1.xml"/></Relationships>`,
      "ppt/theme/theme1.xml": `${XML}<a:theme xmlns:a="${A}" name="Sample"><a:themeElements><a:clrScheme name="Sample"><a:dk1><a:srgbClr val="26231F"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="2F5D8A"/></a:dk2><a:lt2><a:srgbClr val="F4EFE4"/></a:lt2><a:accent1><a:srgbClr val="2F5D8A"/></a:accent1><a:accent2><a:srgbClr val="C8553D"/></a:accent2><a:accent3><a:srgbClr val="66A182"/></a:accent3><a:accent4><a:srgbClr val="EDAE49"/></a:accent4><a:accent5><a:srgbClr val="00798C"/></a:accent5><a:accent6><a:srgbClr val="D1495B"/></a:accent6><a:hlink><a:srgbClr val="2F5D8A"/></a:hlink><a:folHlink><a:srgbClr val="55504A"/></a:folHlink></a:clrScheme><a:fontScheme name="Sample"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Sample"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    }),
  );
}

writeFileSync(join(out, "index.json"), JSON.stringify(rows, null, 2) + "\n");
console.log(`made ${rows.length} sample files in ${out}`);
for (const r of rows) console.log(`  ${r.name}  ${r.mediaType}  ${r.byteSize} bytes`);
