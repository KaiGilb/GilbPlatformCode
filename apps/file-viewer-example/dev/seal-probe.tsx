// Dev-only page for scripts/seal-proof/seal-proof.mjs. It holds things a viewer must never reach (a cookie, a localStorage key, a global),
// and mounts the REAL SealedFrame (or the real FileView) with a hostile viewer from dev/hostile.ts. Never shipped.
import { createRoot, type Root } from "react-dom/client";
import "../styles/app.css";
import { FileView, FileViewHostContext, type FileViewHost, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import SealedFrame from "@kaigilb/gilbplatformcode-sealed-frame";
import { hostileSource, type HostileConfig } from "./hostile";

type Ev = { t: number; kind: string; data?: unknown };
const w = window as unknown as Record<string, unknown>;
const events: Ev[] = [];
const note = (kind: string, data?: unknown) => events.push({ t: Math.round(performance.now()), kind, data });
w.__events = events;
w.SECRET = "GLOBAL_SECRET_43";
document.cookie = "app_cookie=COOKIE_SECRET_41; path=/";
localStorage.setItem("app_ls", "LS_SECRET_42");
sessionStorage.setItem("app_ss", "SS_SECRET_44");
history.pushState({}, "", "#a");
history.pushState({}, "", "#b");
window.addEventListener("popstate", () => note("popstate", location.href));
window.addEventListener("hashchange", () => note("hashchange", location.href));

// Every link row that ever shows is written down, so a forged link that flashes in and out is still seen.
new MutationObserver(() => {
  for (const el of document.querySelectorAll('[data-testid="file-view-link"]')) {
    const text = el.querySelector("span")?.getAttribute("title") ?? "";
    if (!events.some((e) => e.kind === "link-row" && e.data === text)) note("link-row", text);
  }
}).observe(document.body, { childList: true, subtree: true });

let root: Root | null = null;
const cfg = (): HostileConfig => w.__cfg as HostileConfig;
const container = () => {
  root?.unmount();
  const el = document.getElementById("probe-root")!;
  root = createRoot(el);
  return root;
};
const encode = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;

w.__mountFrame = (row: string, opts: { capMb?: number } = {}) => {
  container().render(
    <div style={{ width: 640, height: 360 }}>
      <SealedFrame
        viewer="markdown"
        bytes={new Blob(["# file"])}
        name="hostile.md"
        load={async () => ({ js: encode(hostileSource(row, cfg(), opts)), assets: {} })}
        onShown={() => note("shown")}
        onState={(s) => note("state", s)}
        onFail={(k) => note("fail", k)}
        onLink={(u) => note("link", u.slice(0, 80))}
        onEsc={() => note("esc")}
      />
    </div>,
  );
};

const file = (name: string, size: number): ViewFile => ({
  id: name, entityUri: `https://files.example.test/base/e/${name}`, name, mediaType: "text/markdown", byteSize: size, updatedAt: 1, ended: false,
});

// The real FileView, fed the bytes through a host (its readFile answers with the text; fetch is answered here for the viewer's code). With `row` set, the viewer's code is hostile;
// without it, the real Markdown viewer's code is fetched from the dev server.
w.__mountFile = (spec: { name: string; text: string; row?: string; width?: number }) => {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/@fileview/")) {
      note("viewer-fetch", url);
      if (spec.row) return new Response(hostileSource(spec.row, cfg()), { status: 200, headers: { "content-type": "text/javascript" } });
      return realFetch(input, init);
    }
    return new Response(new TextEncoder().encode(spec.text), { status: 200, headers: { "content-type": "application/octet-stream" } });
  };
  const size = new TextEncoder().encode(spec.text).length;
  const host: FileViewHost = {
    readFile: async (f) => ({ kind: "ok", blob: new Blob([new TextEncoder().encode(spec.text)], { type: f.mediaType }), url: f.entityUri }),
    saveFile: async (f) => ({ kind: "ok", blob: new Blob([new TextEncoder().encode(spec.text)]), url: f.entityUri }),
    fetchMessage: () => "The file could not be read.",
  };
  container().render(
    <div style={{ width: spec.width ?? 720, maxWidth: "100%", margin: "16px auto", padding: 16, background: "var(--surface)", border: "1px solid var(--line)", borderRadius: "var(--r-md)" }}>
      <h2 style={{ margin: "0 0 8px", fontSize: 16, color: "var(--ink)" }}>{spec.name}</h2>
      <FileViewHostContext.Provider value={host}>
        <FileView file={file(spec.name, size)} />
      </FileViewHostContext.Provider>
      <p style={{ marginTop: 12, fontSize: 13, color: "var(--ink-soft)" }}>The facts list sits here.</p>
    </div>,
  );
};
w.__probeReady = true;
