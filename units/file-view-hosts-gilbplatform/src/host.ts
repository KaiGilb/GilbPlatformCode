// The file viewer's host for GilbPlatform vaults. Each member makes the one call the source app made at the place the viewer now asks the host
// (source repo KaiGilb/GilbApp, commit e45779dfba74085f10844e122e00acb6f3b41230), with the same arguments taken from the file.
import type { FileViewHost } from "@kaigilb/gilbplatformcode-file-viewer";
import { fileFetchMessage } from "./fetchMessage";
import { downloadFileOutcome } from "./readFile";
import { downloadFileToDisk } from "./saveFile";

/**
 * The host that reads from, and saves out of, the vault that holds a file. Give it to the viewer with `FileViewHostContext.Provider`.
 * The platform's origin and the session must be set first (`setBaseOrigin`, `setLwsAuth`, or `configureLiveApp`).
 */
export function gilbPlatformFileViewHost(): FileViewHost {
  return {
    // src/components/fileview/useFileViewPhase.ts:44
    readFile: (file, { maxBytes }) => downloadFileOutcome(file.id, file.entityUri ?? null, { maxBytes }),
    // src/components/fileview/useDownload.ts:13
    saveFile: (file) => downloadFileToDisk(file.id, file.name, file.entityUri ?? null),
    // src/components/fileview/useFileViewPhase.ts:38 and useDownload.ts:14
    fetchMessage: fileFetchMessage,
  };
}
