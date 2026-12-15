import { Suspense, useRef, useState } from "react";
import { cn } from "@kaigilb/gilbplatformcode-class-merge";
import type { SealedFrameHandle } from "@kaigilb/gilbplatformcode-sealed-frame";
import { useImageZoom } from "@kaigilb/gilbplatformcode-file-view-image";
import type { ViewFile } from "./host";
import type { ViewKind } from "./kind";
import { FileViewBody } from "./FileViewBody";
import { FileViewLinkRow } from "./FileViewLinkRow";
import { Icon, ToolButton } from "./FileViewControls";
import { FileViewToolbar, type KindControls } from "./FileViewToolbar";
import { FRAME_KINDS } from "./fileViewWords";
import type { Download } from "./useDownload";
import type { Phase } from "./useFileViewPhase";
import { useFinder } from "./useFinder";
import { useFrameSession } from "./useFrameSession";
import { useFullWindow } from "./useFullWindow";
import { usePaging } from "./usePaging";

type Props = {
  file: ViewFile;
  kind: ViewKind | null;
  /** This file's own phase, or null before the first one is set. */
  phase: Phase | null;
  stateKey: string;
  download: Download;
  onUndecodable: () => void;
};

function useControls(p: Props, session: ReturnType<typeof useFrameSession>, frame: React.RefObject<SealedFrameHandle | null>) {
  const [wrap, setWrap] = useState(true);
  const zoom = useImageZoom();
  const text = p.phase?.kind === "text" ? p.phase.text : null;
  const finder = useFinder({ kind: p.kind, frame, state: session.state, text });
  const pages = usePaging(frame, session.state, "page", { at: "page", total: "pages", noun: "Page" });
  const slides = usePaging(frame, session.state, "slide", { at: "slide", total: "slides", noun: "Slide" });
  const frameKind = p.kind !== null && FRAME_KINDS.has(p.kind);
  const shown = frameKind && session.shownId === session.frameId && !session.failed;
  const controls: KindControls = {
    kind: p.kind, shown, frame, state: session.state, pages, slides, finder, wrap, zoom,
    toggleWrap: () => setWrap((w) => !w),
    fitImage: () => zoom.setScale(null),
    imageFit: zoom.scale === null,
  };
  return { controls, finder, zoom, wrap };
}

/** The shown file: its toolbar, the link row, and the box. Full window is this same element made large, so nothing re-mounts. */
export function FileViewOpen(p: Props) {
  const { file, download } = p;
  const session = useFrameSession(p.stateKey);
  const win = useFullWindow();
  const frame = useRef<SealedFrameHandle>(null);
  const { controls, finder, zoom, wrap } = useControls(p, session, frame);
  const { full } = win;
  return (
    <section
      ref={win.section}
      data-testid="file-view"
      data-full={full ? "true" : "false"}
      role={full ? "dialog" : undefined}
      aria-modal={full ? true : undefined}
      aria-label={full ? file.name : undefined}
      // m-0, border-0, auto size and no max: the browser's popover defaults would otherwise shrink the box.
      className={cn("flex flex-col gap-2", full && "fixed inset-0 z-[80] m-0 h-auto max-h-none w-auto max-w-none border-0 bg-[var(--paper)] p-3 text-[var(--ink)] overflow-visible")}
    >
      <FileViewToolbar
        name={file.name}
        full={full}
        frameFailed={session.failed}
        controls={controls}
        onFull={win.open}
        onClose={() => win.closeFull()}
        fullButtonRef={win.fullButton}
        closeButtonRef={win.closeButton}
        downloadButton={<DownloadButton download={download} />}
      />
      {session.link && <FileViewLinkRow link={session.link} onClose={() => session.setLink(null)} />}
      {(p.phase?.kind === "image" || p.phase?.kind === "svg") && p.phase.note && (
        <p className="text-[12.5px] text-[var(--ink-soft)]" role="status" title={p.phase.kind === "svg" ? p.phase.noteTitle : undefined}>{p.phase.note}</p>
      )}
      <div
        className={cn("relative rounded-[var(--r-md)] border border-[var(--line-2)] bg-[var(--paper)] overflow-hidden", full ? "flex-1 min-h-0" : "h-[clamp(240px,55vh,720px)]")}
        data-testid="file-view-box"
      >
        <Suspense fallback={<p className="p-3 text-[13px] text-[var(--ink-soft)]" role="status">Opening…</p>}>
          <FileViewBody
            file={file} phase={p.phase} session={session} frame={frame} finder={finder} zoom={zoom} wrap={wrap}
            download={download} onUndecodable={p.onUndecodable} onEsc={win.onFrameEsc}
          />
        </Suspense>
      </div>
      {download.note && <p className="text-[12.5px] text-[var(--ink-soft)]" role="status">{download.note}</p>}
    </section>
  );
}

function DownloadButton({ download }: { download: Download }) {
  return (
    <ToolButton label="Download" onClick={() => void download.download()} disabled={download.downloading}>
      <Icon><path d="M12 3v12" /><path d="m7 11 5 5 5-5" /><path d="M5 21h14" /></Icon>
    </ToolButton>
  );
}
