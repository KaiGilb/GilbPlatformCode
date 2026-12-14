// licences-bundled.mjs: the parts we ship that sit INSIDE an npm package (or inside a file we copy) and are not an npm package of their own, so the
// package scan of licences-collect.mjs never sees them: the wasm decoders inside pdf.js, the Rust crates inside the Office parsers, the data tables inside
// the Office viewer's code. Each row is tied to the package that brings it (`inside`); its licence text is read from a file in
// node_modules at build time (never typed here); `covers` names the dist files the row accounts for, which is what the build check (uncoveredFiles) reads.
// Found by listing every non-JS file in dist/ and every large data blob inside the viewers' chunks of a built app (2026-12-13); the evidence is on each row.
import { existsSync } from "node:fs";
import path from "node:path";

/** The part of a Markdown text from the line `heading` (for example `## Rust / WebAssembly`) to the next heading of the same or a higher level; empty when there is none. */
export function sectionOf(text, heading) {
  const lines = text.split("\n");
  const level = /^#+/.exec(heading)[0].length;
  const from = lines.findIndex((l) => l.trim() === heading);
  if (from < 0) return "";
  let to = lines.length;
  for (let i = from + 1; i < lines.length; i++) {
    const m = /^(#+)\s/.exec(lines[i]);
    if (m && m[1].length <= level) {
      to = i;
      break;
    }
  }
  return lines.slice(from, to).join("\n").trim();
}

/**
 * name, inside (the npm package that brings it), license (SPDX; `AND` when two apply to one part), source, texts (files under the repo root, joined in this order; `{ file, sections }` takes only those parts of a Markdown file: the row then shows its own part of a long notice),
 * covers (dist files it accounts for: a pattern on the path from dist/), evidence (what was seen in the built app).
 */
export const BUNDLED = [
  {
    name: "JBIG2 decoder (wasm)",
    inside: "pdfjs-dist",
    license: "BSD-3-Clause AND Apache-2.0",
    source: "https://github.com/mozilla/pdf.js",
    texts: ["node_modules/pdfjs-dist/wasm/LICENSE_JBIG2", "node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2"],
    covers: /^assets\/fileview-pdf-jbig2-[0-9a-f]{10}\.wasm$/,
    evidence: "dist/assets/fileview-pdf-jbig2-*.wasm is node_modules/pdfjs-dist/wasm/jbig2.wasm (PDFium's BSD-3-Clause code, pdf.js's Apache-2.0 build files)",
  },
  {
    name: "OpenJPEG decoder (wasm)",
    inside: "pdfjs-dist",
    license: "BSD-2-Clause AND Apache-2.0",
    source: "https://github.com/mozilla/pdf.js",
    texts: ["node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG", "node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG"],
    covers: /^assets\/fileview-pdf-openjpeg-[0-9a-f]{10}\.wasm$/,
    evidence: "dist/assets/fileview-pdf-openjpeg-*.wasm is node_modules/pdfjs-dist/wasm/openjpeg.wasm (OpenJPEG's BSD-2-Clause code, pdf.js's Apache-2.0 build files)",
  },
  {
    name: "Adobe CMap files (PDF character maps)",
    inside: "pdfjs-dist",
    license: "BSD-3-Clause",
    source: "https://github.com/mozilla/pdf.js",
    texts: ["node_modules/pdfjs-dist/cmaps/LICENSE"],
    covers: /^assets\/fileview-pdf-[\w.-]+\.bcmap$/,
    evidence: "168 dist/assets/fileview-pdf-*.bcmap files are the files of node_modules/pdfjs-dist/cmaps (Adobe's licence file sits beside them)",
  },
  {
    name: "Rust crates in the Word, Excel and PowerPoint parsers (wasm)",
    inside: "@silurus/ooxml",
    // The package's own notice: each crate is under MIT and/or Apache-2.0 (the table says which), unicode-ident also carries Unicode-3.0.
    license: "MIT AND Apache-2.0 AND Unicode-3.0",
    source: "https://github.com/yukiyokotani/office-open-xml-viewer",
    texts: [{ file: "node_modules/@silurus/ooxml/THIRD_PARTY_NOTICES.md", sections: ["## Rust / WebAssembly", "### Apache License 2.0 (full text)"] }],
    covers: /^assets\/fileview-(?:word-docx|excel-xlsx|powerpoint-pptx)_parser_bg-[0-9a-f]{10}\.wasm$/,
    evidence: "dist/assets/fileview-{word-docx,excel-xlsx,powerpoint-pptx}_parser_bg-*.wasm; the crate list is the package's THIRD_PARTY_NOTICES.md (not read out of the binaries)",
  },
  {
    name: "Unicode character data (bidi classes, line breaking, widths, joining)",
    inside: "@silurus/ooxml",
    license: "Unicode-3.0",
    source: "https://www.unicode.org/license.txt",
    texts: [{ file: "node_modules/@silurus/ooxml/THIRD_PARTY_NOTICES.md", sections: ["## Unicode Character Database data", "### Unicode License v3 (full text)"] }],
    covers: null,
    evidence: "the bidi class table (`\"L\",\"R\",\"AL\",...,\"NSM\"`) is in dist/assets/fileview-{word,excel,powerpoint}-*.js, from @silurus/ooxml char-data.generated",
  },
  {
    name: "Adobe Symbol encoding table, Wingdings and Webdings code tables",
    inside: "@silurus/ooxml",
    license: "LicenseRef-Unicode-Symbol-Notice",
    source: "https://www.unicode.org/Public/MAPPINGS/VENDORS/ADOBE/symbol.txt",
    texts: [{ file: "node_modules/@silurus/ooxml/THIRD_PARTY_NOTICES.md", sections: ["## Symbol and dingbat font encoding tables"] }],
    covers: null,
    evidence: "the module symbol-encoding-* of @silurus/ooxml is in dist/assets/fileview-{word,excel,powerpoint}-*.js",
  },
  {
    name: "LibreOffice preset shapes",
    inside: "@silurus/ooxml",
    // MPL-2.0 file-level terms: the data is compiled into the viewer's code (a changed form); the source form is the upstream file named in the notice.
    // The row carries the licence TEXT too (the same file resvg's row reads), not only its address: the text and the source address ship.
    license: "MPL-2.0",
    source: "https://github.com/LibreOffice/core/blob/500a70ba19d9c1207fd9121531950e55a70fd940/oox/source/drawingml/customshapes/presetShapeDefinitions.xml",
    texts: [{ file: "node_modules/@silurus/ooxml/THIRD_PARTY_NOTICES.md", sections: ["## DrawingML preset geometry data"] }, "src/fileview-frames/notices/resvg-MPL-2.0.txt"],
    covers: null,
    evidence: "the preset table (`star5: { adj: [...] }` and the others) is in dist/assets/fileview-{word,excel,powerpoint}-*.js, in the module segment-line-* of @silurus/ooxml (presets.json)",
  },
];

/** Files that need no licence row because we make them: our own plugins' notices and lists, and the version file. Everything else must be covered. */
export const OWN_GENERATED = [
  /^assets\/fileview-[a-z]+-LICENSE\.txt$/,
  /^assets\/fileview-[a-z]+-lazy-[0-9a-f]{10}\.json$/,
  /^(?:version|licences)\.json$/,
  /^dist-manifest\.json$/,
  // Written by the host's own build plugins (a bridge manifest, a PWA manifest).
  /^claude-code-bridge\.json$/,
  /^manifest\.webmanifest$/,
];

const CODE_OR_PAGE = /\.(?:m?js|css|html|map)$/;

/**
 * The non-code files of dist/ that no row accounts for. A file is accounted for when
 *  - it was made from a file of an npm package that has a row (`originals`: the bundler's own record of the source of each asset), or
 *  - a row's `covers` names it, or it is one of OWN_GENERATED, or it is a file of our own `public/` folder.
 * `files`: paths from dist/ with `/`; `originals`: path -> source file ids; `packageNames`: the npm packages listed; `rows`: every row with a `covers`.
 */
export function uncoveredFiles({ files, originals, packageNames, rows, root, packageOf }) {
  return files.filter((f) => {
    if (CODE_OR_PAGE.test(f)) return false;
    if (OWN_GENERATED.some((re) => re.test(f))) return false;
    if (rows.some((r) => r.covers && r.covers.test(f))) return false;
    if ((originals.get(f) ?? []).some((id) => packageNames.has(packageOf(id)))) return false;
    return !existsSync(path.join(root, "public", f));
  });
}
