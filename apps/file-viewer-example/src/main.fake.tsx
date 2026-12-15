import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { fakeFileViewHost, fakeFiles } from "./fakeHost";
import type { SampleRow } from "./types";

// dev:fake: the host serves made-up sample files from this app's own `public/samples/` (made by `npm run samples`). Nothing leaves the page.
function Root() {
  const [rows, setRows] = useState<SampleRow[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const host = useMemo(() => fakeFileViewHost(), []);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}samples/index.json`)
      .then((r) => (r.ok ? (r.json() as Promise<SampleRow[]>) : Promise.reject(new Error(`the sample list answered ${r.status}`))))
      .then(setRows, (e: Error) => setProblem(`Could not read the sample list: ${e.message}. Run npm run samples.`));
  }, []);
  if (rows === null && !problem) return <p style={{ padding: 16 }}>Loading the samples…</p>;
  return <App files={fakeFiles(rows ?? [])} host={host} line="Sample files (fake mode: nothing leaves this page)" problem={problem} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
