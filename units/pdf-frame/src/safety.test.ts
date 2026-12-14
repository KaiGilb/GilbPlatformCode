// @vitest-environment node
// The safety options of the PDF viewer, read from its source: each one must be present with its value, so a change that
// turns one back on fails here. The viewer itself is proved in a real browser by the source app, not here.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./pdf.ts", import.meta.url), "utf8");
// The call that opens the document, from `pdfjs.getDocument({` to its closing `} as never);`.
const open = source.slice(source.indexOf("pdfjs.getDocument({"), source.indexOf("} as never);", source.indexOf("pdfjs.getDocument({")));
// The call that makes the page viewer.
const makeWithComments = source.slice(source.indexOf("new PDFViewer({"), source.indexOf("} as never);", source.indexOf("new PDFViewer({")));
const make = makeWithComments.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");

describe("pdf.ts safety options", () => {
  it("finds both calls", () => {
    expect(open.length).toBeGreaterThan(50);
    expect(make.length).toBeGreaterThan(50);
  });
  it.each([
    "isEvalSupported: false,",
    "enableXfa: false,",
    "disableAutoFetch: true,",
    "disableStream: true,",
    "disableRange: true,",
    "useWorkerFetch: false,",
    "maxImageSize: MAX_IMAGE_PIXELS,",
  ])("getDocument has %s", (line) => {
    expect(open).toContain(line);
  });
  it("the page viewer has maxCanvasPixels: MAX_CANVAS_PIXELS, and no scripting manager", () => {
    expect(make).toContain("maxCanvasPixels: MAX_CANVAS_PIXELS,");
    expect(make).not.toMatch(/scriptingManager\s*:/);
    expect(make).toContain("annotationEditorMode: pdfjs.AnnotationEditorType.NONE,");
  });
  it("turns nothing on that must stay off", () => {
    expect(source).not.toMatch(/isEvalSupported:\s*true|enableXfa:\s*true|disableAutoFetch:\s*false|disableStream:\s*false|disableRange:\s*false|enableScripting:\s*true|useWorkerFetch:\s*true/);
  });
  it("the pixel caps are 30 million for a picture and 16 million for a canvas", async () => {
    expect(source).toContain("export const MAX_IMAGE_PIXELS = 30_000_000;");
    expect(source).toContain("export const MAX_CANVAS_PIXELS = 16_000_000;");
  });
});
