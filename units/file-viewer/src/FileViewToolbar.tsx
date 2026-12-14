import type { ReactNode, Ref, RefObject } from "react";
import type { FrameState, SealedFrameHandle } from "@kaigilb/gilbplatformcode-sealed-frame";
import type { ImageZoom } from "@kaigilb/gilbplatformcode-file-view-image";
import type { ViewKind } from "./kind";
import { FindControls } from "./FindControls";
import { Icon, ToolButton } from "./FileViewControls";
import { num } from "./fileViewWords";
import { PageBox } from "./PageBox";
import type { Finder } from "./useFinder";
import type { Paging } from "./usePaging";

/** Everything the buttons of one kind need to read and to ask. */
export type KindControls = {
  kind: ViewKind | null;
  /** A frame's document is on screen (the buttons of a document appear only then). */
  shown: boolean;
  frame: RefObject<SealedFrameHandle | null>;
  state: FrameState | null;
  pages: Paging;
  slides: Paging;
  finder: Finder;
  wrap: boolean;
  toggleWrap: () => void;
  fitImage: () => void;
  zoom: ImageZoom;
  imageFit: boolean;
};

const MAGNIFIER = (
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </>
);

function ZoomButtons({ c }: { c: KindControls }) {
  return (
    <>
      <ToolButton label="Zoom out" onClick={() => c.frame.current?.cmd("zoom", -1)}>
        <Icon>{MAGNIFIER}<path d="M8 11h6" /></Icon>
      </ToolButton>
      <ToolButton label="Zoom in" onClick={() => c.frame.current?.cmd("zoom", 1)}>
        <Icon>{MAGNIFIER}<path d="M8 11h6" /><path d="M11 8v6" /></Icon>
      </ToolButton>
    </>
  );
}

function FitButton({ c, label = "Fit width" }: { c: KindControls; label?: string }) {
  return (
    <ToolButton label={label} onClick={() => c.frame.current?.cmd("fit")}>
      <Icon><path d="M4 5v14" /><path d="M20 5v14" /><path d="M8 12h8" /><path d="m11 9-3 3 3 3" /><path d="m13 9 3 3-3 3" /></Icon>
    </ToolButton>
  );
}

/** PDF, Word and PowerPoint: Previous, the page box, Next, zoom, fit and Find. */
function PagedButtons({ c, noun }: { c: KindControls; noun: "page" | "slide" }) {
  const paging = noun === "page" ? c.pages : c.slides;
  return (
    <>
      <ToolButton label={`Previous ${noun}`} title={paging.title} onClick={() => paging.step(-1)} disabled={!paging.canPrev}>
        <Icon><path d="m6 15 6-6 6 6" /></Icon>
      </ToolButton>
      <PageBox paging={paging} />
      <ToolButton label={`Next ${noun}`} title={paging.title} onClick={() => paging.step(1)} disabled={!paging.canNext}>
        <Icon><path d="m6 9 6 6 6-6" /></Icon>
      </ToolButton>
      <ZoomButtons c={c} />
      <FitButton c={c} />
      <FindControls finder={c.finder} />
    </>
  );
}

/** An SVG: zoom and fit (it is drawn again at each size). No page box and no Find: the picture has no text to search. */
function SvgButtons({ c }: { c: KindControls }) {
  return (
    <>
      <ZoomButtons c={c} />
      <FitButton c={c} label="Fit to the box" />
    </>
  );
}

/** Excel: Previous and Next sheet (the sheets sit side by side in the tab strip, so the two point left and right), zoom and Find. */
function SheetButtons({ c }: { c: KindControls }) {
  const sheet = num(c.state?.sheet);
  const sheets = num(c.state?.sheets);
  const name = typeof c.state?.sheetName === "string" ? c.state.sheetName : "";
  const title = sheet !== null && sheets !== null && sheets > 0 ? `Sheet ${sheet} of ${sheets}${name ? `: ${name}` : ""}` : undefined;
  return (
    <>
      <ToolButton label="Previous sheet" title={title} onClick={() => c.frame.current?.cmd("prevSheet")} disabled={sheet === null || sheet <= 1}>
        <Icon><path d="m15 6-6 6 6 6" /></Icon>
      </ToolButton>
      <ToolButton label="Next sheet" title={title} onClick={() => c.frame.current?.cmd("nextSheet")} disabled={sheet === null || sheets === null || sheet >= sheets}>
        <Icon><path d="m9 6 6 6-6 6" /></Icon>
      </ToolButton>
      <ZoomButtons c={c} />
      <FindControls finder={c.finder} />
    </>
  );
}

function ImageButtons({ c }: { c: KindControls }) {
  const { zoom } = c;
  const level = `(${zoom.percent} %)`;
  return (
    <>
      <ToolButton label="Zoom out" title={`Zoom out ${level}`} onClick={() => zoom.stepZoom(-1)} disabled={zoom.natural === 0}>
        <Icon>{MAGNIFIER}<path d="M8 11h6" /></Icon>
      </ToolButton>
      <ToolButton label="Zoom in" title={`Zoom in ${level}`} onClick={() => zoom.stepZoom(1)} disabled={zoom.natural === 0}>
        <Icon>{MAGNIFIER}<path d="M8 11h6" /><path d="M11 8v6" /></Icon>
      </ToolButton>
      <ToolButton label="Fit to the box" onClick={c.fitImage} pressed={c.imageFit}>
        <Icon><rect x="3" y="4" width="18" height="16" rx="2" /><path d="m6 7 4 4" /><path d="M10 8v3H7" /><path d="m18 17-4-4" /><path d="M14 16v-3h3" /></Icon>
      </ToolButton>
    </>
  );
}

function TextButtons({ c }: { c: KindControls }) {
  return (
    <>
      <ToolButton label={c.wrap ? "Turn line wrap off" : "Turn line wrap on"} onClick={c.toggleWrap} pressed={c.wrap}>
        <Icon><path d="M3 6h18" /><path d="M3 12h13a3 3 0 0 1 0 6h-4" /><path d="m14 15-3 3 3 3" /><path d="M3 18h4" /></Icon>
      </ToolButton>
      <FindControls finder={c.finder} />
    </>
  );
}

/** The buttons that belong to the kind of file shown. A document's appear when its first page is on screen. */
export function KindButtons({ c }: { c: KindControls }) {
  switch (c.kind) {
    case "pdf":
    case "word":
      return c.shown ? <PagedButtons c={c} noun="page" /> : null;
    case "powerpoint":
      return c.shown ? <PagedButtons c={c} noun="slide" /> : null;
    case "excel":
      return c.shown ? <SheetButtons c={c} /> : null;
    case "markdown":
      return c.shown ? <FindControls finder={c.finder} /> : null;
    case "svg":
      return c.shown ? <SvgButtons c={c} /> : null;
    case "image":
      return <ImageButtons c={c} />;
    default:
      return <TextButtons c={c} />;
  }
}

type ToolbarProps = {
  name: string;
  full: boolean;
  /** An error line in the box has its own buttons; the toolbar then shows none of its own. */
  frameFailed: boolean;
  controls: KindControls;
  onFull: () => void;
  onClose: () => void;
  fullButtonRef: Ref<HTMLButtonElement>;
  closeButtonRef: Ref<HTMLButtonElement>;
  downloadButton: ReactNode;
};

/** The one wrapping row of buttons (and small controls) above the box; in Full window it also holds the file's name and Close. */
export function FileViewToolbar(p: ToolbarProps) {
  if (p.frameFailed && !p.full) return null;
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="file-view-toolbar">
      {p.full && <span className="min-w-0 max-w-[40%] truncate text-[13px] font-medium text-[var(--ink)] mr-2">{p.name}</span>}
      {!p.frameFailed && <KindButtons c={p.controls} />}
      {!p.full && !p.frameFailed && (
        <ToolButton label="Full window" onClick={p.onFull} buttonRef={p.fullButtonRef}>
          <Icon><path d="M15 3h6v6" /><path d="M9 21H3v-6" /><path d="m21 3-7 7" /><path d="m3 21 7-7" /></Icon>
        </ToolButton>
      )}
      {!p.frameFailed && p.downloadButton}
      {p.full && (
        <span className="ml-auto">
          <ToolButton label="Close" onClick={p.onClose} buttonRef={p.closeButtonRef}>
            <Icon><path d="M6 6l12 12" /><path d="M18 6 6 18" /></Icon>
          </ToolButton>
        </span>
      )}
    </div>
  );
}
