// The PowerPoint viewer. It runs inside the sealed frame (see frameHtml.ts), where it can reach nothing, and shows the deck with silurus's
// PptxScrollViewer (@silurus/ooxml): all slides under each other, drawn on canvas, with a text layer for selecting and finding. The parser's wasm arrives with `start`;
// silurus's own Worker and fetch are answered by the resolver (office-frame-kit's resolver.ts), which refuses every other address.
// Nothing in a deck runs or plays: no macro, no animation, no video or audio (media playback is left off). A picture that is a link to an address is not fetched.
// No web font is ever asked for: text is drawn in the machine's own fonts. A TIFF picture is shown as silurus's "TIFF image unavailable" box: its opt-in TIFF part (@silurus/ooxml/tiff) was tried and left off, because with it a slide that has a TIFF is not drawn at all.
// An outside link never navigates the frame (window.open is the app's `link` message); a link to another slide jumps within the deck.
// The frame's work is the shared one in office-frame-kit's scrollFrame.ts; this file names what is PowerPoint's own.
import "@kaigilb/gilbplatformcode-office-frame-kit/shim";
import { PptxScrollViewer } from "@silurus/ooxml/pptx";
import { runScrollFrame, type ScrollSpec } from "@kaigilb/gilbplatformcode-office-frame-kit/scrollFrame";
import type { OfficeHost } from "@kaigilb/gilbplatformcode-office-frame-kit/host";

const OUR_CSS = `
html,body{background:var(--paper-2,#e8e8e8)}
#root{position:relative;overflow:hidden;background:var(--paper-2,#e8e8e8)}
#fv-ppt{position:absolute;inset:0}
`;
const PAGE_SHADOW = "0 1px 3px rgba(0,0,0,.28)";

const POWERPOINT: ScrollSpec<PptxScrollViewer> = {
  css: OUR_CSS,
  mountId: "fv-ppt",
  wasmName: "pptx_parser_bg.wasm",
  noun: "slide",
  make: (mount, wasmUrl, h) =>
    new PptxScrollViewer(mount, {
      enableTextSelection: true,
      hiddenSlideMode: "skip",
      enableMediaPlayback: false,
      gap: 16,
      paddingTop: 16,
      paddingBottom: 16,
      paddingLeft: 16,
      paddingRight: 16,
      // The frame's own variable, set by the bootstrap from the app's theme, so light, dark and a theme change need nothing more here.
      background: "var(--paper-2, #e8e8e8)",
      pageShadow: PAGE_SHADOW,
      wasmUrl,
      onVisibleSlideChange: h.onVisible,
      onScaleChange: h.onScale,
      onError: h.onError,
    }),
  load: (v, data) => v.load(data),
  count: (v) => v.visibleSlideCount,
  scrollTo: (v, index) => v.scrollToSlide(Math.max(0, Math.min(Math.max(0, v.slideCount - 1), index)), { behavior: "auto" }),
};

export default function start(host: OfficeHost): Promise<void> {
  return runScrollFrame(host, POWERPOINT);
}
