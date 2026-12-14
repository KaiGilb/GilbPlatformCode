import { FILE_EMPTY_BODY, FILE_TOO_LARGE, FileView, FileViewHostContext, type FileFetchOutcome, type FileViewHost, type ViewFile } from "../src/index";

// Where this app serves a file's bytes.
const addressOf = (file: ViewFile) => `/files/${encodeURIComponent(file.id)}`;

async function read(file: ViewFile, maxBytes: number | null): Promise<FileFetchOutcome> {
  const url = addressOf(file);
  try {
    const res = await fetch(url);
    if (res.status === 401 || res.status === 403) return { kind: "forbidden", status: res.status, url };
    if (res.status === 404) return { kind: "gone", url };
    if (!res.ok) return { kind: "failed", status: res.status, url, detail: null };
    // Refuse a file over the limit on its own length first, then as it was read.
    if (maxBytes !== null && Number(res.headers.get("content-length")) > maxBytes) return { kind: "failed", status: res.status, url, detail: FILE_TOO_LARGE };
    const blob = await res.blob();
    if (maxBytes !== null && blob.size > maxBytes) return { kind: "failed", status: res.status, url, detail: FILE_TOO_LARGE };
    if (blob.size === 0) return { kind: "failed", status: res.status, url, detail: FILE_EMPTY_BODY };
    return { kind: "ok", blob, url };
  } catch {
    return { kind: "failed", status: null, url, detail: null };
  }
}

const host: FileViewHost = {
  readFile: (file, { maxBytes }) => read(file, maxBytes),
  async saveFile(file) {
    const outcome = await read(file, null);
    if (outcome.kind !== "ok") return outcome;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(outcome.blob);
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(link.href);
    return outcome;
  },
  fetchMessage(outcome, name) {
    const what = name ? `"${name}"` : "this file";
    if (outcome.kind === "gone") return `${what} is no longer here.`;
    if (outcome.kind === "forbidden") return `You may not read ${what} (${outcome.status}).`;
    return `Couldn't get ${what}. Try again.`;
  },
};

export function Viewer({ file }: { file: ViewFile }) {
  return (
    <FileViewHostContext.Provider value={host}>
      <FileView file={file} />
    </FileViewHostContext.Provider>
  );
}
