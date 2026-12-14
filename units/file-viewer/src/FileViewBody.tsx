import { lazy, type RefObject } from "react";
import type { SealedFrameHandle } from "@kaigilb/gilbplatformcode-sealed-frame";
import type { ImageZoom } from "@kaigilb/gilbplatformcode-file-view-image";
import type { ViewFile } from "./host";
import { DownloadTextButton, FileViewLine } from "./FileViewLine";
import { TextButton } from "./FileViewControls";
import { EMPTY, FRAME_WORDS, OWN_WORDS } from "./fileViewWords";
import type { Download } from "./useDownload";
import type { Finder } from "./useFinder";
import type { FrameSession } from "./useFrameSession";
import type { Phase } from "./useFileViewPhase";

// One lazy body per kind. The sealed frame (and, only when a note is opened, its viewer code) stays out of the main chunk.
const TextView = lazy(() => import("@kaigilb/gilbplatformcode-text-view"));
const ImageView = lazy(() => import("@kaigilb/gilbplatformcode-file-view-image"));
const SealedFrame = lazy(() => import("@kaigilb/gilbplatformcode-sealed-frame"));

const OPENING = <p className="p-3 text-[13px] text-[var(--ink-soft)]" role="status">Opening…</p>;

export type BodyProps = {
  file: ViewFile;
  phase: Phase | null;
  session: FrameSession;
  frame: RefObject<SealedFrameHandle | null>;
  finder: Finder;
  zoom: ImageZoom;
  wrap: boolean;
  download: Download;
  onUndecodable: () => void;
  onEsc: () => void;
};

type FrameViewer = "markdown" | "svg" | "pdf" | "word" | "excel" | "powerpoint";

/** The line that stands in for a viewer that failed: its own words where it has them, and the buttons that can help. */
function FrameFailure({ viewer, p }: { viewer: FrameViewer; p: BodyProps }) {
  const kind = p.session.fail!.kind;
  const own = viewer === "markdown" ? undefined : OWN_WORDS[viewer][kind];
  const retry = kind !== "too-big" && !own;
  return (
    <div className="p-3">
      <FileViewLine
        message={own ?? FRAME_WORDS[kind]}
        note={p.download.note}
        buttons={
          <>
            <DownloadTextButton onClick={() => void p.download.download()} disabled={p.download.downloading} />
            {kind === "updated" && <TextButton onClick={() => window.location.reload()}>Reload</TextButton>}
            {kind !== "updated" && retry && <TextButton onClick={p.session.retry}>Try again</TextButton>}
          </>
        }
      />
    </div>
  );
}

function FrameBody({ viewer, blob, p }: { viewer: FrameViewer; blob: Blob; p: BodyProps }) {
  const { session } = p;
  if (session.failed) return <FrameFailure viewer={viewer} p={p} />;
  return (
    <>
      <SealedFrame
        key={session.frameId}
        ref={p.frame}
        viewer={viewer}
        bytes={blob}
        name={p.file.name}
        onShown={(st) => {
          session.setShownId(session.frameId);
          if (st) session.setState(st);
        }}
        onState={session.setState}
        onWantFind={p.finder.open}
        onWantDownload={() => void p.download.download()}
        onFail={(k) => session.setFail({ id: session.frameId, kind: k })}
        onLink={session.onLink}
        onEsc={p.onEsc}
      />
      {session.shownId !== session.frameId && (
        <p className="absolute left-3 top-3 text-[13px] text-[var(--ink-soft)]" role="status">Opening…</p>
      )}
    </>
  );
}

function ImageBody({ blob, p }: { blob: Blob; p: BodyProps }) {
  const { zoom } = p;
  return (
    <ImageView
      blob={blob}
      alt={p.file.name}
      scale={zoom.scale}
      onToggle={() => zoom.setScale((s) => (s === null ? 1 : null))}
      onNatural={zoom.setNatural}
      onFit={zoom.setFitScale}
      onUndecodable={p.onUndecodable}
    />
  );
}

/** What fills the box: the file's own content, or the one word that says it is coming. */
export function FileViewBody(p: BodyProps) {
  const { phase } = p;
  if (!phase || phase.kind === "opening") return OPENING;
  switch (phase.kind) {
    case "text":
      return <TextView text={phase.text} wrap={p.wrap} marks={p.finder.marks} />;
    case "image":
      return <ImageBody blob={phase.blob} p={p} />;
    case "empty":
      return <p className="p-3 text-[13px] text-[var(--ink-soft)]" role="status">{EMPTY}</p>;
    case "failed":
    case "cannot":
      return null;
    default:
      return <FrameBody viewer={phase.kind} blob={phase.blob} p={p} />;
  }
}
