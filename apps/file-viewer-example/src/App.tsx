import { useState } from "react";
import { FileView, FileViewHostContext, clearFileBytes, type FileViewHost, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import { OpenSourceLicencesPage } from "@kaigilb/gilbplatformcode-licences-page";

export interface AppProps {
  /** The files to list. */
  files: ViewFile[];
  /** Reads, saves and words each file (the fake host, or the GilbPlatform one). */
  host: FileViewHost;
  /** The line under the title: which vault or which samples. */
  line: string;
  /** Present in live mode. */
  onSignOut?: () => void;
  /** Present in live mode when the vault holds more files than the list shows. */
  onMore?: () => void;
  /** A sentence about the file list (it could not be read). */
  problem?: string | null;
  /** The page's path; the app's one other page is `/licences`. Default: the address bar's. */
  path?: string;
}

export const LICENCES_PATH = "/licences";

export function App({ files, host, line, onSignOut, onMore, problem, path }: AppProps) {
  const here = (path ?? window.location.pathname).replace(/\/+$/, "");
  const [pickedId, setPickedId] = useState<string | null>(null);
  if (here === LICENCES_PATH) {
    return (
      <div className="mx-auto max-w-3xl p-4">
        <OpenSourceLicencesPage back={<a href="/" data-testid="licences-back">Back to the files</a>} />
      </div>
    );
  }
  const file = files.find((f) => f.id === pickedId) ?? null;
  return (
    <FileViewHostContext.Provider value={host}>
      <main className="mx-auto flex max-w-6xl flex-col gap-3 p-4">
        <header className="flex flex-wrap items-baseline gap-3">
          <h1 className="m-0 text-xl font-semibold">File viewer</h1>
          <span className="text-sm text-[var(--ink-soft)]" data-testid="line">{line}</span>
          <span className="ml-auto flex gap-3 text-sm">
            <a href={LICENCES_PATH} data-testid="licences-link">Licences</a>
            {onSignOut ? (
              <button
                type="button"
                className="cursor-pointer border-0 bg-transparent p-0 text-[var(--accent-ink)] underline"
                onClick={() => {
                  clearFileBytes();
                  onSignOut();
                }}
              >
                Sign out
              </button>
            ) : null}
          </span>
        </header>
        {problem ? <p role="alert" className="m-0 text-[var(--bad-ink)]">{problem}</p> : null}
        <div className="flex flex-col gap-4 md:flex-row">
          <nav aria-label="Files" className="md:w-72 md:shrink-0">
            {files.length === 0 && !problem ? <p className="m-0 text-[var(--ink-soft)]" data-testid="no-files">This vault lists no files.</p> : null}
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {files.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    data-testid="file-row"
                    data-file={f.name}
                    aria-current={f.id === pickedId ? "true" : undefined}
                    onClick={() => setPickedId(f.id)}
                    className={`w-full cursor-pointer rounded-[var(--r-sm)] border border-[var(--line)] px-2 py-1 text-left ${f.id === pickedId ? "bg-[var(--accent-soft)]" : "bg-[var(--surface)]"}`}
                  >
                    <span className="block break-all">{f.name || "(no name)"}</span>
                    <span className="block text-xs text-[var(--ink-soft)]">{f.mediaType || "unknown type"}, {f.byteSize} bytes</span>
                  </button>
                </li>
              ))}
            </ul>
            {onMore ? (
              <button type="button" data-testid="more-files" className="mt-2 cursor-pointer" onClick={onMore}>
                Show more files
              </button>
            ) : null}
          </nav>
          <section className="min-w-0 flex-1" aria-label="The file">
            {file ? <FileView key={file.id} file={file} /> : <p className="m-0 text-[var(--ink-soft)]" data-testid="pick-one">Pick a file to see it.</p>}
          </section>
        </div>
      </main>
    </FileViewHostContext.Provider>
  );
}
