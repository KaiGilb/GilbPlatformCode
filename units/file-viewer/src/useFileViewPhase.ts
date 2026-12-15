import { useEffect, useState } from "react";
import { FILE_EMPTY_BODY, FILE_TOO_LARGE, useFileViewHost, type FileFetchOutcome, type FileViewHost, type ViewFile } from "./host";
import { decodeText } from "@kaigilb/gilbplatformcode-text-view";
import { getFileBytes, putFileBytes } from "./fileBytesCache";
import { plainImageRefusal } from "@kaigilb/gilbplatformcode-picture-bound";
import { MAX_VIEW_BYTES, type ViewKind } from "./kind";
import { svgNote } from "@kaigilb/gilbplatformcode-svg-note";
import { bytesOf, CANNOT, MARKDOWN_FRAME_MAX_BYTES, PICTURE_TOO_BIG, SVG_MAX_BYTES, TOO_BIG, UNREADABLE } from "./fileViewWords";

export type Phase =
  | { key: string; kind: "opening" }
  | { key: string; kind: "empty" }
  | { key: string; kind: "failed"; message: string }
  | { key: string; kind: "cannot"; message: string }
  | { key: string; kind: "text"; text: string }
  | { key: string; kind: "image"; blob: Blob; note?: string }
  | { key: string; kind: "markdown"; blob: Blob }
  | { key: string; kind: "svg"; blob: Blob; note?: string; noteTitle?: string }
  | { key: string; kind: "pdf"; blob: Blob }
  | { key: string; kind: "word"; blob: Blob }
  | { key: string; kind: "excel"; blob: Blob }
  | { key: string; kind: "powerpoint"; blob: Blob };

/** The vault lists no bytes: there is nothing to fetch (the door would call a 200 with no body a broken read). An ended file still asks, so it can say it is gone. */
export function isEmptyFile(file: ViewFile): boolean {
  return file.byteSize === 0 && !file.ended;
}

type Want = { file: ViewFile; key: string; kind: ViewKind | null; mime: string | null };
type Live = () => boolean;

/** The words for a read that did not give bytes: the file is too big, the door gave nothing, or the door's own sentence. */
function failedPhase(outcome: Exclude<FileFetchOutcome, { kind: "ok" }>, file: ViewFile, key: string, host: FileViewHost): Phase {
  if (outcome.kind === "failed" && outcome.detail === FILE_TOO_LARGE) return { key, kind: "cannot", message: TOO_BIG };
  // A 200 with no bytes for a file listed larger: the vault answered, so the line must not blame the connection.
  if (outcome.kind === "failed" && outcome.detail === FILE_EMPTY_BODY) return { key, kind: "cannot", message: UNREADABLE };
  return { key, kind: "failed", message: host.fetchMessage(outcome, file.name) };
}

async function fetchOutcome(file: ViewFile, host: FileViewHost): Promise<FileFetchOutcome> {
  try {
    // The same door and address as Download, bounded so a huge file is refused on its length.
    return await host.readFile(file, { maxBytes: MAX_VIEW_BYTES });
  } catch {
    return { kind: "failed", status: null, url: "", detail: null };
  }
}

/** The renderer reads UTF-8 only: a file with a UTF-16 byte-order mark is made UTF-8 for the frame (Download still gives the original bytes). */
export function utf8Of(raw: ArrayBuffer): ArrayBuffer {
  const u = new Uint8Array(raw);
  const utf16 = (u[0] === 0xff && u[1] === 0xfe) || (u[0] === 0xfe && u[1] === 0xff);
  const text = utf16 ? decodeText(raw)?.text : undefined;
  return text === undefined ? raw : new TextEncoder().encode(text).buffer;
}

/** An SVG goes to the sealed frame as bytes; the browser's own SVG engine is never given the file. One over the byte limit gets a line. */
async function svgBytesPhase(blob: Blob, want: Want, live: Live): Promise<Phase | null> {
  const { key } = want;
  if (blob.size > SVG_MAX_BYTES) return { key, kind: "cannot", message: PICTURE_TOO_BIG };
  const raw = await bytesOf(blob);
  if (!live()) return null;
  const bytes = utf8Of(raw);
  const shown: Phase = { key, kind: "svg", blob: new Blob([bytes], { type: "application/octet-stream" }) };
  // The text is read only to know what to say about parts not drawn or text in another font; it is never parsed or shown.
  const note = svgNote(new TextDecoder("utf-8").decode(bytes));
  return note ? { ...shown, note: note.line, noteTitle: note.title } : shown;
}

/** A picture's size is read from its own header first: a small file can claim billions of pixels, and the page must never be asked to decode that. */
async function imagePhase(blob: Blob, want: Want, live: Live): Promise<Phase | null> {
  try {
    // The plain viewer reads the WHOLE file (at most the view limit, 50 MiB): a later frame header, image descriptor or chunk is what a decoder allocates for.
    const head = new Uint8Array(await bytesOf(blob));
    if (!live()) return null;
    const refused = plainImageRefusal(head);
    if (refused) return { key: want.key, kind: "cannot", message: refused === "too-big" ? PICTURE_TOO_BIG : CANNOT };
  } catch {
    // Fail closed: bytes that cannot be read here are not handed to the browser to decode.
    return { key: want.key, kind: "cannot", message: CANNOT };
  }
  return { key: want.key, kind: "image", blob: new Blob([blob], { type: want.mime ?? "application/octet-stream" }) };
}

/** Text, a note or a document, from the bytes. The bytes' Blob is kept for a frame, so Try again makes a fresh copy without a second download. */
async function bytesPhase(blob: Blob, want: Want, live: Live): Promise<Phase | null> {
  const { key, kind } = want;
  const raw = await bytesOf(blob);
  if (!live()) return null;
  const kept = () => new Blob([raw], { type: "application/octet-stream" });
  if (kind === "pdf" || kind === "word" || kind === "excel" || kind === "powerpoint") return { key, kind, blob: kept() };
  const decoded = decodeText(raw);
  if (!decoded) return { key, kind: "cannot", message: CANNOT };
  if (kind === "markdown" && raw.byteLength <= MARKDOWN_FRAME_MAX_BYTES) return { key, kind: "markdown", blob: kept() };
  return { key, kind: "text", text: decoded.text };
}

/** The same file is not read twice in a session: its bytes, if kept, are used; else they are read once and kept. */
async function loadPhase(want: Want, live: Live, host: FileViewHost): Promise<Phase | null> {
  const { file, key } = want;
  let blob = getFileBytes(key);
  if (!blob) {
    const outcome = await fetchOutcome(file, host);
    if (!live()) return null;
    if (outcome.kind !== "ok") return failedPhase(outcome, file, key, host);
    if (outcome.blob.size === 0) return { key, kind: "cannot", message: UNREADABLE };
    blob = outcome.blob;
    putFileBytes(key, blob);
  }
  if (want.kind === "svg") return svgBytesPhase(blob, want, live);
  if (want.kind === "image") return imagePhase(blob, want, live);
  return bytesPhase(blob, want, live);
}

/**
 * The fetch and its phase: nothing is fetched until `wanted`, and a reply that arrives after the file changed is dropped.
 * `file` itself is read at the start only: a new object for the same file (the same key) must not fetch again.
 */
export function useFileViewPhase(want: Want, wanted: boolean, attempt: number): Phase | null {
  const host = useFileViewHost();
  const [phase, setPhase] = useState<Phase | null>(null);
  useEffect(() => {
    if (!wanted) return undefined;
    let current = true;
    setPhase({ key: want.key, kind: "opening" });
    void loadPhase(want, () => current, host).then((next) => {
      if (current && next) setPhase(next);
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want.key, wanted, attempt]);
  return phase;
}
