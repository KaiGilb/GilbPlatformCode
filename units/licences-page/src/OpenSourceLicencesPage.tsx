import { useEffect, useState, type ReactNode } from "react";

/** One package of the list the build writes (the licences-build unit): the text is a key into `texts`. */
export interface LicencePackage {
  name: string;
  version: string;
  license: string;
  source: string;
  text: string | null;
  /** The package a part comes in, for parts that are no npm package of their own (a decoder, a table): shown in the hover title only. */
  inside?: string;
}
export interface LicencesFile {
  packages: LicencePackage[];
  texts: Record<string, string>;
}

/** Where the list is: a file with a fixed name, written by the licences-build plugin (served the same way in dev). */
export const LICENCES_URL = `${import.meta.env.BASE_URL}licences.json`;
export const LICENCES_HEADING = "Open-source licences";
export const LICENCES_LINE = "This app uses these open-source parts. Each is used as its makers publish it.";
export const LICENCES_LOAD_FAILED = "The list of open-source licences could not be loaded.";
export const LICENCE_NO_TEXT = "No licence text came with this part.";

export type Load = { state: "loading" } | { state: "failed" } | { state: "ready"; file: LicencesFile };

/** Fetches the list once, when the page opens. */
function useLicences(url: string = LICENCES_URL): Load {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  useEffect(() => {
    const ctl = new AbortController();
    fetch(url, { signal: ctl.signal, credentials: "omit", cache: "no-cache" })
      .then((r) => (r.ok ? (r.json() as Promise<LicencesFile>) : Promise.reject(new Error(String(r.status)))))
      .then((file) => setLoad({ state: "ready", file }))
      .catch(() => {
        if (!ctl.signal.aborted) setLoad({ state: "failed" });
      });
    return () => ctl.abort();
  }, [url]);
  return load;
}

/** A source address is shown as a link only when it is a web address. */
const isWeb = (s: string) => /^https?:\/\//.test(s);

function Row({ p, text }: { p: LicencePackage; text: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-[var(--line-2)] py-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} title={p.inside ? `inside ${p.inside}` : undefined} className="text-left text-[14px] font-medium text-[var(--ink)] underline underline-offset-2">
          {p.name} {p.version}
        </button>
        <span className="text-[14px] text-[var(--ink-soft)]">{p.license}</span>
        {isWeb(p.source) && (
          <a href={p.source} target="_blank" rel="noopener noreferrer" className="break-all text-[14px] text-[var(--ink)] underline underline-offset-2">
            Source
          </a>
        )}
      </div>
      {open && (
        <pre data-testid="licence-text" className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words text-[12px] leading-snug text-[var(--ink)]">
          {text ?? LICENCE_NO_TEXT}
        </pre>
      )}
    </li>
  );
}

/** What the page draws for a state of the load (apart from the fetch, so the architecture gate can show every state). */
export function LicencesView({ load, back }: { load: Load; back?: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-full max-w-2xl flex-col gap-4 px-4 py-8">
      <h1 className="text-[20px] font-semibold text-[var(--ink)]">{LICENCES_HEADING}</h1>
      <p className="text-[14px] leading-snug text-[var(--ink)]">{LICENCES_LINE}</p>
      {load.state === "loading" && <p className="text-[14px] text-[var(--ink-soft)]">Loading…</p>}
      {load.state === "failed" && (
        <p role="status" className="text-[16px] text-[var(--bad-ink)]">
          {LICENCES_LOAD_FAILED}
        </p>
      )}
      {load.state === "ready" && (
        <ul>
          {load.file.packages.map((p) => (
            <Row key={`${p.name}@${p.version}`} p={p} text={p.text ? (load.file.texts[p.text] ?? null) : null} />
          ))}
        </ul>
      )}
      {back}
    </main>
  );
}

/** The page at `/licences`: one row per open-source part that reaches the browser. */
export function OpenSourceLicencesPage({ back, url }: { back?: ReactNode; url?: string }) {
  return <LicencesView load={useLicences(url)} back={back} />;
}

export default OpenSourceLicencesPage;