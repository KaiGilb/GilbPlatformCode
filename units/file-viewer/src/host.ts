// What the file viewer needs from the app it sits in. Each member replaces one call the source made outside the unit and outside the
// units it draws; its doc comment names that call (source app, src/components/fileview/, file:line). The viewer reads the host through
// a React context; with no provider it throws a message that names the context.

import { createContext, useContext } from "react";

// The outcome of one read of a file's bytes: a copy of the union at the source's src/lib/base/files.ts lines 356-366 (type only).
export type FileFetchOutcome =
  | { kind: "ok"; blob: Blob; url: string }
  /** 404 at the file entity's OWN vault host. The one case that may be called absence. */
  | { kind: "gone"; url: string }
  /** 404, but no entity URI was held, so the request went to the BASE_ORIGIN fallback door.
   *  This is a statement about our addressing, ⛔ never about the vault's contents. */
  | { kind: "unaddressed"; url: string }
  /** 401 / 403 — the bytes may well be there; we are not permitted to read them. */
  | { kind: "forbidden"; status: number; url: string }
  /** Any other non-2xx, a zero-length 200 body, or a transport/throw. */
  | { kind: "failed"; status: number | null; url: string; detail: string | null };

// Two constants copied from the source's src/lib/base/files.ts lines 414-417: the `detail` of a `failed` outcome the viewer words itself.
/** The `detail` of a `failed` outcome for a bounded read whose answer was larger than the bound. */
export const FILE_TOO_LARGE = "too large";
/** The `detail` of a `failed` outcome for a 200 that carried no bytes (the vault answered, but the read gave nothing). */
export const FILE_EMPTY_BODY = "empty body";

/**
 * The file fields the viewer reads, with the types of the source app's `VaultFile`. Every `file.` use in the unit is one of these:
 * id (key, read, save), name (kind, labels, save), mediaType (kind), byteSize (size limits, key), updatedAt (key), ended (empty
 * check) and entityUri (passed to the host with the file).
 */
export interface ViewFile {
  /** The file's id: the handle a host reads and saves it by. */
  id: string;
  /** The address the host may need to find the file's bytes; the source passed `file.entityUri ?? null`. */
  entityUri: string;
  /** The stored name: its extension picks the viewer, and it is the label and the saved file's name. */
  name: string;
  /** The media type the vault holds; used when the name's extension does not decide. */
  mediaType: string;
  /** The size in bytes the vault lists: 0 means nothing is fetched; over the limits means Open or no view. */
  byteSize: number;
  /** The last write time (epoch ms); with the id and size it stands in for a content hash in the cache key. */
  updatedAt: number;
  /** True when the vault marks the file ended; an ended file still asks, so it can say it is gone. */
  ended: boolean;
}

export interface FileViewHost {
  /**
   * The file's bytes, refusing a file over `maxBytes` (an outcome of kind "failed" with detail FILE_TOO_LARGE). Replaces
   * `downloadFileOutcome(file.id, file.entityUri ?? null, { maxBytes: MAX_VIEW_BYTES })` (source useFileViewPhase.ts:44).
   * Called inside the viewer's async read, once per file the bytes of which are not already kept.
   */
  readFile(file: ViewFile, opts: { maxBytes: number }): Promise<FileFetchOutcome>;

  /**
   * Saves the file to the person's disk. Replaces `downloadFileToDisk(file.id, file.name, file.entityUri ?? null)`
   * (source useDownload.ts:13). Called when the person presses Download.
   */
  saveFile(file: ViewFile): Promise<FileFetchOutcome>;

  /**
   * The sentence for a failed outcome, with the file's name quoted when one is given. Replaces
   * `fileFetchMessage(outcome, file.name)` (source useFileViewPhase.ts:38 and useDownload.ts:14).
   */
  fetchMessage(outcome: FileFetchOutcome, name?: string | null): string;
}

export const FileViewHostContext = createContext<FileViewHost | null>(null);

export function useFileViewHost(): FileViewHost {
  const host = useContext(FileViewHostContext);
  if (!host) throw new Error("file-viewer: wrap the app in <FileViewHostContext.Provider value={host}>");
  return host;
}
