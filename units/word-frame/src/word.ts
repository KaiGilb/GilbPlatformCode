// The Word viewer. It runs inside the sealed frame (see frameHtml.ts), where it can reach nothing, and shows the file with silurus's
// DocxScrollViewer (@silurus/ooxml): pages drawn on canvas, with a text layer for selecting and finding. The parser's wasm arrives with `start`;
// silurus's own Worker and fetch are answered by the resolver (office-frame-kit's resolver.ts), which refuses every other address.
// No web font is ever asked for: text is drawn in the machine's own fonts (silurus falls back to installed fonts when the document's font is missing).
// An outside link never navigates the frame (window.open is the app's `link` message); an inside link jumps within the document.
// The frame's work is the shared one in office-frame-kit's scrollFrame.ts; this file names what is Word's own.
import "@kaigilb/gilbplatformcode-office-frame-kit/shim";
import { DocxScrollViewer } from "@silurus/ooxml/docx";
import { runScrollFrame, type ScrollSpec } from "@kaigilb/gilbplatformcode-office-frame-kit/scrollFrame";
import type { OfficeHost } from "@kaigilb/gilbplatformcode-office-frame-kit/host";

const OUR_CSS = `
html,body{background:var(--paper-2,#e8e8e8)}
#root{position:relative;overflow:hidden;background:var(--paper-2,#e8e8e8)}
#fv-word{position:absolute;inset:0}
`;
const PAGE_SHADOW = "0 1px 3px rgba(0,0,0,.28)";

const WORD: ScrollSpec<DocxScrollViewer> = {
  css: OUR_CSS,
  mountId: "fv-word",
  wasmName: "docx_parser_bg.wasm",
  noun: "page",
  make: (mount, wasmUrl, h) =>
    new DocxScrollViewer(mount, {
      enableTextSelection: true,
      progressiveLayout: true,
      gap: 16,
      paddingTop: 16,
      paddingBottom: 16,
      paddingLeft: 16,
      paddingRight: 16,
      // The frame's own variable, set by the bootstrap from the app's theme, so light, dark and a theme change need nothing more here.
      background: "var(--paper-2, #e8e8e8)",
      pageShadow: PAGE_SHADOW,
      wasmUrl,
      onVisiblePageChange: h.onVisible,
      onScaleChange: h.onScale,
      onError: h.onError,
    }),
  load: (v, data) => v.load(data),
  count: (v) => v.pageCount,
  scrollTo: (v, index) => v.scrollToPage(Math.max(0, Math.min(Math.max(0, v.pageCount - 1), index)), { behavior: "auto" }),
};

export default function start(host: OfficeHost): Promise<void> {
  return runScrollFrame(host, WORD);
}
