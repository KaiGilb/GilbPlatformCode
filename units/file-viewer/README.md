Needs: class-merge, file-view-image, open-popups, picture-bound, sealed-frame, sheet-history, svg-note, svg-xml-kit, text-view

# file-viewer

Shows a file in the page safely: text and pictures in place; Markdown, SVG, PDF, Word, Excel and PowerPoint each in a sealed, network-less frame; with zoom, find, paging, full window and download.

## What this is

Shows a file in the page safely: text and pictures in place; Markdown, SVG, PDF, Word, Excel and PowerPoint each in a sealed, network-less frame; with zoom, find, paging, full window and download. You give it a host that reads the file's bytes.

It is the engine and the entry point in one unit: one component, `FileView`, and the host it reads the file's bytes through.

- `FileView({ file })` (default export too): `file` is a `ViewFile`. It picks the viewer from the file's name, then its media type (`viewKind`), and draws one `<section data-testid="file-view">`. Nothing is fetched until it is wanted: a file listed with 0 bytes shows "This file is empty."; a file over 10 MB (`AUTO_OPEN_BYTES`) waits for the person to press Open; a file over 50 MB (`MAX_VIEW_BYTES`), and a kind it has no viewer for, gets a line with Download. A reply that arrives after the file changed is dropped. The file's bytes are kept in memory for the session (120 MB, the least recently used out first), so the same file is not read twice; they are never put in `localStorage`, IndexedDB or the Cache API.
- Text and pictures are drawn in the page (`text-view`, `file-view-image`). Markdown, SVG, PDF, Word, Excel and PowerPoint are drawn in a sealed frame (`sealed-frame`) that has no network and no access to the page. A note over 2 MB (`MARKDOWN_FRAME_MAX_BYTES`) is shown as plain text instead.
- The toolbar: Zoom out, Zoom in, Fit (a picture, an SVG, a document), Previous and Next page (a PDF or Word file) or slide (PowerPoint) or sheet (Excel) with a page box, Find (text, Markdown, PDF, Word, Excel, PowerPoint), line wrap (text), Full window and Download. A document's buttons appear when its first page is on screen. Full window is the same element made large (nothing re-mounts), closes with Esc or the system Back, and puts the page behind it out of reach.
- A link inside a frame is shown in one row with Close and Open; it opens in a new window with `noopener,noreferrer`, and only for a safe address.
- `FileViewHostContext`, `useFileViewHost`, `FileViewHost`, `ViewFile`, `FileFetchOutcome`, `FILE_TOO_LARGE`, `FILE_EMPTY_BODY`: the host seam (below).
- `viewKind(name, mediaType)` and `ViewKind`; the limits `MAX_VIEW_BYTES` (50 MiB), `AUTO_OPEN_BYTES` (10 MiB) and `MARKDOWN_FRAME_MAX_BYTES` (2 MiB).
- `clearFileBytes()`: empties the kept bytes. The host calls it at sign-out, so the next person in the tab starts with none of the last one's files.

## What this is not

- Not a file list, an uploader or a file's detail page. It shows one file it is given.
- Not the viewers. The Markdown, SVG, PDF, Word, Excel and PowerPoint code runs in the sealed frame and comes from the frame units; this unit holds none of it, only the frame that runs it (`sealed-frame`) and the controls.
- Not the file reads. It never fetches: the host does, through `readFile` and `saveFile`. The host for GilbPlatform vaults is the unit `file-view-hosts-gilbplatform`: it reads a file's bytes from the vault that holds it, saves it to disk, and words each outcome.
- Not the picture viewer for a person's photo or the full-screen picture viewer (`picture-viewer`, `vault-picture-viewer`), and not `file-download-outcome` (an older unit that holds a download's outcome; this unit takes a host instead).
- Not a printer or an editor. A file is shown, found in, paged and downloaded; nothing is changed.

## How to take it

Package: `@kaigilb/gilbplatformcode-file-viewer`

The quickest start is the example app `apps/file-viewer-example` in this repository. From a clone, in that folder:

```sh
npm ci
npm run dev:fake        # http://localhost:5283  made-up files from public/samples/
npm run dev:live        # http://localhost:5251/?vault=<name>   a real vault
```

`dev:fake` lists eight sample kinds (text, Markdown, SVG, picture, PDF, Word, Excel, PowerPoint) and shows each in the viewer, with nothing leaving the page. `npm run dev:live` signs in to GilbPlatform (an email address, then the code sent by email) and opens the files of a vault the person can read. `npm run seal-proof -- <playwright-folder> <out.md>` proves in real browsers that the sealed frame reaches nothing. Its `vite.config.ts` and `src/main.live.tsx` are the wiring to copy.

To take the unit into your own app, from a clone of this repository, `node scripts/peers.mjs units/file-viewer` prints the install line:

```sh
npm install --install-links react@^19.0.0 <path-to-the-library>/units/class-merge <path-to-the-library>/units/file-view-image <path-to-the-library>/units/open-popups <path-to-the-library>/units/picture-bound <path-to-the-library>/units/sealed-frame <path-to-the-library>/units/sheet-history <path-to-the-library>/units/svg-xml-kit <path-to-the-library>/units/svg-note <path-to-the-library>/units/text-view <path-to-the-library>/units/file-viewer
```

`<path-to-the-library>` is the folder of your clone of this repository (for example `../GilbPlatformCode`).

Put `install-links=true` in your app's `.npmrc`, so the units are installed as copies with their own dependencies (`class-merge` brings `clsx` and `tailwind-merge`). The package ships TypeScript source (`src/`); your bundler compiles it. React 19 is a peer. Run one copy of each unit: `sealed-frame`, `open-popups`, `sheet-history` and `file-viewer` itself hold module state (the loaded frames, the stack of open layers, the history entries, the kept bytes), and two installed copies are two sets.

**The sealed frames.** The six viewers run in a sealed frame whose code your build supplies as the module `virtual:fileview-frames`, made by the unit `fileview-frames-plugin` (Vite 8). Install the plugin and the frame units you want, and name each viewer by its key (`markdown`, `svg`, `pdf`, `word`, `excel`, `powerpoint`; the keys are the names `sealed-frame` is asked for):

```ts
// vite.config.ts
import path from "node:path";
import { defineConfig } from "vite";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const frame = (name: string, file: string) => path.resolve("node_modules/@kaigilb", `gilbplatformcode-${name}`, "src", file);

export default defineConfig({
  plugins: [
    fileviewFrames({
      entries: {
        word: frame("word-frame", "word.ts"),
        excel: frame("excel-frame", "excel.ts"),
        powerpoint: frame("powerpoint-frame", "powerpoint.ts"),
        markdown: frame("markdown-frame", "markdown.ts"),
        pdf: frame("pdf-frame", "pdf.ts"),
        svg: frame("svg-frame", "svg.ts"),
      },
      workers: {
        markdown: frame("markdown-frame", "markdown.worker.ts"),
        svg: frame("svg-frame", "svg.worker.ts"),
      },
    }),
  ],
});
```

All six frame units are in this library. Keep `entries` and `workers` together: when `workers` is given, a viewer whose worker is not named in it has no worker (Markdown and SVG each need theirs). A viewer you leave out has no entry in the module: the viewer for that kind fails with the frame's own line ("The app can't show this file.") and Download still works. Add the module's declaration (`virtual-fileview-frames.d.ts` in `sealed-frame/src`) to your `vite-env.d.ts`. `fileview-frames-plugin`'s README has the plugin's other options and its licence notes.

### Styling

Tailwind utility classes over CSS variables; the unit has no stylesheet of its own. With Tailwind v4, add the unit's source and the sources of the units it draws to the scan, so their classes are generated:

```css
@source "../node_modules/@kaigilb/gilbplatformcode-file-viewer/src";
```

(and the same line for `text-view`, `file-view-image` and `sealed-frame`; the path is from your CSS file). The page must define these variables; without them the controls still work but draw unstyled:

| Variable | What it colours |
| --- | --- |
| `--ink` | The text of the file's name in Full window, of the buttons' labels and of the Find box and page box. |
| `--ink-soft` | The quiet lines ("Opening…", "This file is empty.", a failure sentence, a note above a picture) and the toolbar buttons' icons. |
| `--paper` | The background of the box the file is drawn in, and of Full window. |
| `--surface` | The background of the text buttons (Download, Open, Try again), the Find box and the page box. |
| `--surface-sunken` | The background of the link row. |
| `--line` | The border of the text buttons, the Find box and the page box, and of the link row's Open. |
| `--line-2` | The border of the box and of the link row. |
| `--sel` | The hover background of the toolbar buttons and of the link row's Close. |
| `--focus` | The hover border of the text buttons. |
| `--accent` | The outline of the focused Find box and page box. |
| `--r-md` | The corner radius of the box, the buttons, the Find box and the page box. |

The units it draws read more: `text-view` reads `--ink`, `--accent`, `--accent-ink`, `--accent-soft`, `--line`, `--surface` and `--r-md`; `file-view-image` reads `--ink-soft`; `sealed-frame` copies `--paper`, `--paper-2`, `--surface`, `--surface-sunken`, `--ink`, `--ink-soft`, `--ink-faint`, `--line`, `--line-2`, `--accent`, `--accent-ink`, `--accent-soft`, `--sel`, `--r-sm`, `--r-md`, the body's font family and `data-theme="dark"` into each frame, so a frame matches the page in light and dark. Full window is `position: fixed` with `z-index: 80` (`z-[80]`); where the browser supports popovers it is also put in the browser's top layer, which is above any z-index. The box's height is `clamp(240px, 55vh, 720px)` (all of the window in Full window): the parent needs no height.

## Examples

One complete wiring: the host (here it reads a file by `GET /files/<id>`), the provider and `FileView`. This is the file `test/exampleHost.tsx`, which a test renders; the README holds it word for word.

```tsx
import { FILE_EMPTY_BODY, FILE_TOO_LARGE, FileView, FileViewHostContext, type FileFetchOutcome, type FileViewHost, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";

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
```

At sign-out, call `clearFileBytes()` from the same entry.

## What the host must supply

Three members of `FileViewHost`, given through `FileViewHostContext.Provider`. With no provider, `FileView` and `useFileViewHost` throw `file-viewer: wrap the app in <FileViewHostContext.Provider value={host}>`. Each member replaces one call the source made outside the unit (the source app's `src/components/fileview/`, at commit `e45779df`); the arguments are the same ones, taken from the file.

| Member | Replaces (source) | What the viewer expects |
| --- | --- | --- |
| `readFile(file: ViewFile, { maxBytes: number }): Promise<FileFetchOutcome>` | `downloadFileOutcome(file.id, file.entityUri ?? null, { maxBytes: MAX_VIEW_BYTES })`, `useFileViewPhase.ts:44` | The file's bytes, or an outcome saying why not. It is called with `maxBytes` = `MAX_VIEW_BYTES` (50 MiB): a file over it must come back as `{ kind: "failed", …, detail: FILE_TOO_LARGE }` (the viewer says "This file is too big to show here."), and a read that gives no bytes as `detail: FILE_EMPTY_BODY` (it says "The app can't read this file."). A read that throws is taken as `{ kind: "failed", status: null, url: "", detail: null }`. Called once per file whose bytes are not already kept, never for a file listed with 0 bytes. |
| `saveFile(file: ViewFile): Promise<FileFetchOutcome>` | `downloadFileToDisk(file.id, file.name, file.entityUri ?? null)`, `useDownload.ts:13` | Saves the file to the person's disk. An outcome of any kind but `ok` is worded by `fetchMessage` and shown under the file; a throw is shown as "Couldn't download this file — try again." |
| `fetchMessage(outcome: FileFetchOutcome, name?: string \| null): string` | `fileFetchMessage(outcome, file.name)`, `useFileViewPhase.ts:38` and `useDownload.ts:14` | The sentence for an outcome that is not `ok`, with the file's name quoted when one is given. Only `gone` should say the file is no longer there. |

`ViewFile` is the file fields the viewer reads, with the types of the source app's `VaultFile`: `id: string`, `entityUri: string`, `name: string`, `mediaType: string`, `byteSize: number`, `updatedAt: number` (epoch ms), `ended: boolean`. `id`, `updatedAt` and `byteSize` make the cache key, so a file written again is read again. `entityUri` is passed to the host with the file and the viewer does not look at it; give "" when your files have no address. `FileFetchOutcome` is `ok` (with the `blob` and `url`), `gone`, `unaddressed`, `forbidden` or `failed` (with `status`, `url` and `detail`), as in the source.

The members are not hooks, and they are read at the time of the call: a host that changes between renders is read as it is when a read or a save starts.

The page gives the viewer: the CSS variables above; Tailwind scanning the source; `virtual:fileview-frames` from the build (without it the frame units cannot be loaded); and, at sign-out, a call to `clearFileBytes()`.

## Do not

- Do not give the viewer a host that reads a file over `maxBytes` and returns it. The limit is the viewer's guard against a file that would freeze the tab; `readFile` must refuse it.
- Do not build a new `host` object on every render of the provider's parent. The viewer reads the host when a read or a save starts, so a new object is harmless, but it makes every `useDownload` callback new.
- Do not run two installed copies of this unit or of `sealed-frame`, `open-popups` or `sheet-history`: the kept bytes, the loaded frames, the stack of open layers and the history entries are module state.
- Do not put a person's file in `localStorage`, IndexedDB or the Cache API from your `readFile` to make it faster for the viewer: the viewer's own cache is memory only on purpose, and `clearFileBytes` cannot empty yours.
- Do not name your app in the words. The viewer says "the app" ("The app can't show this file yet.").

## Wrong readings

These are kept as the source app has them (extraction does not fix them); each is on the list for the owner.

- "A file over 50 MB is fetched and refused." It is not fetched when the vault's listing already says it is over (`byteSize > MAX_VIEW_BYTES`): the line comes first. `readFile` only sees a file that was listed within the limit but read larger.
- "The README of the source's file viewer says text and pictures." The source's own README line ("text and pictures") is stale: the viewer also shows Markdown, SVG, PDF, Word, Excel and PowerPoint. It was not copied; this README names all of them.
- "`num` is one function." It is written twice: here (`fileViewWords.ts`) and in `sealed-frame` (`num.ts`); `bytesOf` is also written here and in `sealed-frame`'s `frameSession.ts`. They are the same code, not shared.
- "`FRAME_DOC_KINDS` is used." It is not: `fileViewWords.ts` exports it and nothing reads it. It is kept.
- "The zoom steps are one list." `ZOOM_STEPS` is written in `file-view-image`, in `office-frame-kit` and in the PDF and SVG frames, each its own copy.
- "`entityUri` is optional." The code reads `file.entityUri ?? null`, which suggests it may be missing, but the type (the source's `VaultFile`) says `string`. `ViewFile` keeps `string`.
- "Download and Try again are on every error line." An error line has Download; Try again is added only for a read that failed and for a frame failure that can be retried (not "too big", and not a failure the viewer words itself, such as a locked or unreadable document).
- "The row `utf8Of (UTF-16)` of the timing test times a UTF-16 decode." Its input is UTF-8 text without a byte-order mark, so `utf8Of` returns at once; the row times that path. It is kept as the source has it (`src/utf8Of.timing.test.ts`).
- "`formatBytes` is the library's `format`." The library's `format` unit answers "" for a negative or NaN size; the app's function (copied here as `src/formatBytes.ts`) gives "-1 B" and "NaN KB". The unit keeps the app's.
- "`FileViewLinkRow` is exported." It is a part of the viewer and is not in the entry; the app's design screens import it, nothing in production does.

## Where it came from

The GilbApp file viewer, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/components/fileview/`: `FileView.tsx`, `FileViewBody.tsx`, `FileViewOpen.tsx`, `FileViewToolbar.tsx`, `FileViewControls.tsx`, `FileViewLine.tsx`, `FileViewLinkRow.tsx`, `useFileViewPhase.ts`, `useDownload.ts`, `useFrameSession.ts`, `fileViewWords.ts`, `useFinder.ts`, `FindControls.tsx`, `usePaging.ts`, `PageBox.tsx`, `useFullWindow.ts` (whole files) to `src/` of the same names.
- `src/lib/fileview/`: `kind.ts`, `textFind.ts`, `fileBytesCache.ts` (whole files) to `src/`.
- `src/lib/format.ts` lines 3-14 (`formatBytes`) to `src/formatBytes.ts`: a named copy, because the library's `format` unit differs on NaN and negative sizes.
- `src/lib/base/files.ts` lines 356-366 (the `FileFetchOutcome` type) and 414-417 (`FILE_TOO_LARGE`, `FILE_EMPTY_BODY`) to `src/host.ts`.
- New: `src/host.ts` (the host seam), `src/index.ts` (the entry), `src/formatBytes.ts`.

Copied by script. A diff with comments stripped shows only the named changes below.

Named changes, and only these:

1. **Host seam** (`useFileViewHost()` is called at the top of each hook that needs it, so the hook order is the same on every render; the host is passed on to the plain functions that need it):
   - `useFileViewPhase.ts:44` `downloadFileOutcome(file.id, file.entityUri ?? null, { maxBytes: MAX_VIEW_BYTES })` → `host.readFile(file, { maxBytes: MAX_VIEW_BYTES })`; `fetchOutcome(file)` → `fetchOutcome(file, host)`, `loadPhase(want, live)` → `loadPhase(want, live, host)`, `failedPhase(outcome, file, key)` → `failedPhase(outcome, file, key, host)`; `useFileViewPhase` has `const host = useFileViewHost();` as its first line and passes `host` to `loadPhase`.
   - `useFileViewPhase.ts:38` `fileFetchMessage(outcome, file.name)` → `host.fetchMessage(outcome, file.name)`.
   - `useDownload.ts:13` `downloadFileToDisk(file.id, file.name, file.entityUri ?? null)` → `host.saveFile(file)`; `useDownload.ts:14` `fileFetchMessage(outcome, file.name)` → `host.fetchMessage(outcome, file.name)`; `const host = useFileViewHost();` is its first line; the callback's dependencies `[file.id, file.name, file.entityUri]` → `[file, host]` (it now passes the whole file, and a host that changes is read again).
   - `VaultFile` → `ViewFile` in every file that named it (`FileView.tsx:40`, `FileViewBody.tsx:21`, `FileViewOpen.tsx:20`, `useDownload.ts:6`, `useFileViewPhase.ts:26, 30, 34, 41`).
2. **Import paths.** `frameProtocol` and `./SealedFrame` → the `sealed-frame` package; `decodeText` → the `text-view` package; `./TextView` (lazy) → the `text-view` package; `./ImageView` (lazy) → the `file-view-image` package; `./useImageZoom` → the `file-view-image` package; `svgNote` and `svgWords` → the `svg-note` package; `svgSize` → the `svg-xml-kit` package; `plainImage` → the `picture-bound` package; `../../lib/cn` → the `class-merge` package; `../ui/layers` → the `open-popups` package; `../records/useSheetHistory` → the `sheet-history` package; `../../lib/format` → `./formatBytes`; `kind`, `textFind` and `fileBytesCache` → `./…`. The three `lazy(() => import(…))` of the frame, the text view and the picture view are now the packages' entries, which have a default export: the split point stays a dynamic import. `useFinder.ts:8` `export type TextMarks = { starts: number[]; length: number; at: number };` → `export type { TextMarks } from "<text-view>";`, with `import type { TextMarks } from "<text-view>";` added for the file's own use of the type (a re-export alone does not bring the name into the file).
3. **Words.** Every "GilbApp" in a sentence a person reads → "the app" (at the start of a sentence "The app"), in `fileViewWords.ts`: `CANNOT` ("The app can't show this file yet."), `UNREADABLE` ("The app can't read this file."), `OWN_WORDS.pdf.unreadable` ("The app can't read this PDF."), `.word.unreadable` ("… this document."), `.excel.unreadable` ("… this workbook."), `.powerpoint.unreadable` ("… this presentation."), `FRAME_WORDS.broken`, `.failed` and `.unreadable` ("The app can't show this file."), `.locked` ("This file is locked, so the app can't show it.") and `.updated` ("The app has been updated. Reload the page."). The words of an SVG come from `svg-note`, which already says "the app".
4. **Comments.** Cycle, batch and agent tags are taken out of comments; `fileBytesCache.ts` line 4 says the host clears the cache at sign-out (`clearFileBytes`) where it named the app's file. No code changed.

Tests, from the source's `src/components/fileview/` and `src/lib/fileview/`: `FileView.test.tsx`, `FileView.b7.test.tsx`, `FileView.qa2.test.tsx`, `FileView.svg.test.tsx`, `kind.test.ts`, `fileBytesCache.test.ts` to `src/`; `plainShapes.testkit.ts` (the pictures the tests build) to `test/`; the `utf8Of (UTF-16)` row of `svgScan.timing.test.ts` to `src/utf8Of.timing.test.ts`. Same inputs and expectations; each change:

- The two `vi.mock`s of the app's file calls are gone; every `render` is the `render` of `test/fakeHost.tsx`, which wraps the tree in `FileViewHostContext.Provider` with a fake host (`readFile` is `outcomeMock`, `saveFile` is `diskMock`, `fetchMessage` is the source's `fileFetchMessage` copied, `src/lib/base/files.ts:372-393`). Why: the viewer no longer imports the app's files.
- Three expectations of the call's arguments change shape: `outcomeMock` is called with `(file, { maxBytes })` where it was `(id, entityUri, { maxBytes })`, and `diskMock` with the file where it was `(id, name, entityUri)` (`FileView.test.tsx` three lines, `FileView.svg.test.tsx` one line). Why: the host's members take the file.
- `mk()` and `pdf()` drop `storedWith` and `typeUri`, fields `ViewFile` does not have. Why: `ViewFile` is only what the viewer reads.
- "GilbApp can't …" → "The app can't …" in 15 expectations and one title (two of the expectations, in `FileView.svg.test.tsx`, took "GilbApp" from the source's `svgWords`, which `svg-note` already words as "the app"). Why: the words.
- Paths: `../../lib/fileview/X` → `./X` or `../test/plainShapes.testkit`; `import type { VaultFile }` → `ViewFile` from `./host`.
- Titles and comments lose their tags (`B7 C3:`, `QA2:`, `B2` is now "toolbar icons", `B3 PDF` is now "PDF", and the like), as do the two comments that name an agent.
- `test/setup.ts` is new and slim (the source's `src/test/setup.ts` is app-wide): it cleans up after each test and puts spies back (`vi.restoreAllMocks`), and gives jsdom 25 the two things the source's page (jsdom 29) has: `Blob.prototype.arrayBuffer` (through `FileReader`) and `URL.createObjectURL`/`revokeObjectURL` (a counter). Why: the viewer reads bytes with `arrayBuffer`.
- `test/virtualFileviewFrames.ts` names the six viewers with the address the source's dev server served (`/app/@fileview/<viewer>.js`, no file there). Why: three ported tests count which viewer's files were asked for and match the viewer's name in the address.

Added tests: `host.test.tsx` (11: the wrap message with no provider, from the hook and from `FileView`; the hook gives the provider's host; `readFile` called once with the file and `{ maxBytes: MAX_VIEW_BYTES }`; too large and no bytes are the viewer's own lines; any other failed answer, and a throw, are worded by `fetchMessage` with the file's name; `saveFile` called with the file; a refused save worded by the host; a save that throws), `exports.test.ts` (8: the entry's exports are exactly the list, the default is `FileView`, the limits, the two details, `viewKind`, `clearFileBytes` empties the cache, no word names a host, the words say "the app"), `example.test.tsx` (4: the README's example is in the README word for word, shows the file, saves through the host, says the host's sentence), `hostAgnostic.test.ts` (10, as the other units have it).

Also found as / not the same as:

- `picture-viewer` and `vault-picture-viewer` show a person's picture on its own (a profile photo, a full-screen picture); this unit shows any file, a picture among them, with a toolbar.
- `file-download-outcome` downloads a vault file by GET `/files/<id>` and reports what happened as a value; it is an older unit, stale for this purpose, and this unit takes a host (`FileViewHost`) instead of importing it. Your host may be built on it.
- `file-view-image`, `text-view`, `sealed-frame`, `svg-note`, `svg-xml-kit` and `picture-bound` are the parts it draws with; `fileview-frames-plugin` builds the frames. They are separate units, each taken alone.
- `file-view-hosts-gilbplatform` is the host for GilbPlatform vaults: it reads a file's bytes from the vault (signed, bounded, every failure named), saves it to disk, and words each outcome. Read its README first; for another backend give a host as above.
