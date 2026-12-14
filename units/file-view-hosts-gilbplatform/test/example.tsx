import { FileView, FileViewHostContext, clearFileBytes, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import { gilbPlatformFileViewHost } from "@kaigilb/gilbplatformcode-file-view-hosts-gilbplatform";

// Once, at start-up, before any file is read: the platform's origin and the signed-in session. `configureLiveApp` from
// `lws-session-bridge` does both (see its README); this host reads them and sets nothing.
const host = gilbPlatformFileViewHost();

export function Viewer({ file }: { file: ViewFile }) {
  return (
    <FileViewHostContext.Provider value={host}>
      <FileView file={file} />
    </FileViewHostContext.Provider>
  );
}

// At sign-out: the viewer keeps the bytes it read in memory for the session.
export function onSignOut() {
  clearFileBytes();
}
