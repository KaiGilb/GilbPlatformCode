// @vitest-environment node
// What the build plugin needs of a frame viewer: `src/pdf.ts` has a default export that is a function taking the host,
// and the package entry hands out the same one. PDF.js is replaced by a small fake (its viewer reads browser globals when it loads).
import { describe, expect, it, vi } from "vitest";

vi.mock("pdfjs-dist", () => ({ getDocument: () => ({ promise: new Promise(() => {}) }), AnnotationMode: { ENABLE: 2 }, AnnotationEditorType: { NONE: 0 } }));
vi.mock("pdfjs-dist/web/pdf_viewer.mjs", () => ({ PDFViewer: class {}, EventBus: class {}, PDFLinkService: class {}, PDFFindController: class {} }));

import start from "./pdf";
import * as entry from "./index";

describe("the frame viewer's entry", () => {
  it("has a default export that is a function named start and takes the host", () => {
    expect(typeof start).toBe("function");
    expect(start.name).toBe("start");
    expect(start.length).toBe(1);
  });
  it("is the default export of the package entry too", () => {
    expect(entry.default).toBe(start);
  });
});
