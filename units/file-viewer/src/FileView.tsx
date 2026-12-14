import type { ReactNode } from "react";
import { useState } from "react";
import { formatBytes } from "./formatBytes";
import type { ViewFile } from "./host";
import { AUTO_OPEN_BYTES, imageMime, MAX_VIEW_BYTES, SHOWN_NOW, viewKind, type ViewKind } from "./kind";
import { TextButton } from "./FileViewControls";
import { DownloadTextButton, FileViewLine, LineSection } from "./FileViewLine";
import { FileViewOpen } from "./FileViewOpen";
import { CANNOT, EMPTY, TOO_BIG } from "./fileViewWords";
import { useDownload, type Download } from "./useDownload";
import { isEmptyFile, useFileViewPhase, type Phase } from "./useFileViewPhase";

export { MARKDOWN_FRAME_MAX_BYTES } from "./fileViewWords";

/** A kind whose empty file shows an empty box (the others show a line). */
const EMPTY_BOX_KINDS: ReadonlySet<ViewKind | null> = new Set<ViewKind | null>(["text", "markdown"]);

/** A line in place of the viewer: why the file is not shown, and the buttons that can help. */
function lineFor(message: string, buttons: ReactNode, d: Download): ReactNode {
  return (
    <LineSection>
      <FileViewLine message={message} buttons={buttons} note={d.note} />
    </LineSection>
  );
}

/** The line for a phase that is a failure, or null when the phase is not one. */
function failureLine(mine: Phase | null, kind: ViewKind | null, d: Download, retry: () => void): ReactNode {
  const download = <DownloadTextButton onClick={() => void d.download()} disabled={d.downloading} />;
  if (mine?.kind === "empty" && !EMPTY_BOX_KINDS.has(kind)) return lineFor(EMPTY, download, d);
  if (mine?.kind === "cannot") return lineFor(mine.message, download, d);
  if (mine?.kind !== "failed") return null;
  return lineFor(mine.message, <>{download}<TextButton onClick={retry}>Try again</TextButton></>, d);
}

/**
 * The one door that shows a file's content. Nothing is fetched until it is wanted (a file over
 * 10 MB waits for Open), and a reply that arrives after the file changed is dropped.
 */
export function FileView({ file }: { file: ViewFile }) {
  const kind: ViewKind | null = viewKind(file.name, file.mediaType);
  const mime = kind === "image" ? imageMime(file.name, file.mediaType) : null;
  // The vault row carries no content hash, so the file's id with its write time and size stands in for it.
  const key = `${file.id}|${file.updatedAt}|${file.byteSize}`;
  const unshowable = kind === null || !SHOWN_NOW.has(kind) || (kind === "image" && !mime);
  const tooBig = file.byteSize > MAX_VIEW_BYTES;
  const blocked = unshowable || tooBig;
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [undecodableKey, setUndecodableKey] = useState<string | null>(null);
  const download = useDownload(file);
  const waits = file.byteSize > AUTO_OPEN_BYTES && openedKey !== key;
  const empty = isEmptyFile(file);
  const fetched = useFileViewPhase({ file, key, kind, mime }, !blocked && !waits && !empty, attempt);
  const phase: Phase | null = empty ? { key, kind: "empty" } : fetched;

  const dl = <DownloadTextButton onClick={() => void download.download()} disabled={download.downloading} />;
  if (blocked) return lineFor(tooBig ? TOO_BIG : CANNOT, dl, download);
  if (waits) {
    const open = <TextButton onClick={() => setOpenedKey(key)} title={formatBytes(file.byteSize)}>Open</TextButton>;
    return lineFor("", <>{dl}{open}</>, download);
  }
  // Only a reply made for THIS file's key may show (a state left by another file is not shown).
  const mine = phase && phase.key === key ? phase : null;
  if (undecodableKey === key) return lineFor(CANNOT, dl, download);
  const failure = failureLine(mine, kind, download, () => setAttempt((a) => a + 1));
  if (failure) return failure;
  return <FileViewOpen key={key} file={file} kind={kind} phase={mine} stateKey={key} download={download} onUndecodable={() => setUndecodableKey(key)} />;
}
