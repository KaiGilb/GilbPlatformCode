// The fake mode's host: it serves made-up sample files from this app's own `public/samples/` and reads nothing else. A few names stand for
// the states a vault can answer with, so the viewer's failure lines can be seen without a vault (their ids start with "state-").
import { FILE_TOO_LARGE, type FileFetchOutcome, type FileViewHost, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import { fileFetchMessage } from "@kaigilb/gilbplatformcode-file-view-hosts-gilbplatform";
import type { SampleRow } from "./types";

/** Sample files that stand for a vault's answer, not for bytes. `listedBytes` is what the list says; the read then answers as named. */
export const STATE_FILES: ViewFile[] = [
  { id: "state-toolarge", entityUri: "", name: "too-big-when-read.txt", mediaType: "text/plain", byteSize: 12, updatedAt: 0, ended: false },
  { id: "state-gone", entityUri: "", name: "gone.txt", mediaType: "text/plain", byteSize: 12, updatedAt: 0, ended: false },
  { id: "state-locked", entityUri: "", name: "locked.txt", mediaType: "text/plain", byteSize: 12, updatedAt: 0, ended: false },
  { id: "state-listed-huge", entityUri: "", name: "listed-over-the-limit.bin", mediaType: "application/octet-stream", byteSize: 60 * 1024 * 1024, updatedAt: 0, ended: false },
  { id: "state-empty", entityUri: "", name: "empty.txt", mediaType: "text/plain", byteSize: 0, updatedAt: 0, ended: false },
];

/** The files the fake vault lists: each sample, then the state files. */
export function fakeFiles(rows: SampleRow[]): ViewFile[] {
  const samples = rows.map((r, i): ViewFile => ({ id: `sample-${r.name}`, entityUri: "", name: r.name, mediaType: r.mediaType, byteSize: r.byteSize, updatedAt: 1_700_000_000_000 + i, ended: false }));
  return [...samples, ...STATE_FILES];
}

/** The address a sample is served at (the app's own assets). */
export function sampleUrl(file: ViewFile, base: string = import.meta.env.BASE_URL): string {
  return `${base}samples/${encodeURIComponent(file.name)}`;
}

/** @param fetchImpl the fetch the samples are read with (the page's own, unless a test gives one) */
export function fakeFileViewHost(fetchImpl: typeof fetch = (...a) => fetch(...a)): FileViewHost {
  async function read(file: ViewFile, maxBytes: number | null): Promise<FileFetchOutcome> {
    const url = sampleUrl(file);
    if (file.id === "state-toolarge") return { kind: "failed", status: 200, url, detail: FILE_TOO_LARGE };
    if (file.id === "state-gone") return { kind: "gone", url };
    if (file.id === "state-locked") return { kind: "forbidden", status: 403, url };
    try {
      const res = await fetchImpl(url);
      if (!res.ok) return { kind: "failed", status: res.status, url, detail: null };
      const bytes = await res.blob();
      if (maxBytes !== null && bytes.size > maxBytes) return { kind: "failed", status: res.status, url, detail: FILE_TOO_LARGE };
      // The type is the one the list holds: the page's own server may call an unknown extension anything.
      return { kind: "ok", blob: new Blob([bytes], { type: file.mediaType }), url };
    } catch {
      return { kind: "failed", status: null, url, detail: null };
    }
  }
  return {
    readFile: (file, { maxBytes }) => read(file, maxBytes),
    async saveFile(file) {
      const outcome = await read(file, null);
      if (outcome.kind !== "ok") return outcome;
      const link = document.createElement("a");
      const href = URL.createObjectURL(outcome.blob);
      link.href = href;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 0);
      return outcome;
    },
    fetchMessage: fileFetchMessage,
  };
}
