import { useCallback, useState } from "react";
import { useFileViewHost, type ViewFile } from "./host";

/** Download through the same door as the file list; a refusal or failure becomes one quiet line. */
export function useDownload(file: ViewFile) {
  const host = useFileViewHost();
  const [downloading, setDownloading] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const download = useCallback(async () => {
    setDownloading(true);
    setNote(null);
    try {
      const outcome = await host.saveFile(file);
      if (outcome.kind !== "ok") setNote(host.fetchMessage(outcome, file.name));
    } catch {
      setNote("Couldn't download this file — try again.");
    } finally {
      setDownloading(false);
    }
  }, [file, host]);
  return { downloading, note, download };
}
export type Download = ReturnType<typeof useDownload>;
