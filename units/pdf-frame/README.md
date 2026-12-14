# pdf-frame

## What this is

Shows a PDF inside a sealed frame with pdf.js, locked down: no eval, no XFA, no scripting, no network range/stream fetches, image and canvas pixel caps.

It is one viewer file, `src/pdf.ts` (349 lines), and one small helper, `src/pdfCss.ts` (6 lines). The viewer runs inside the sealed frame of `sealed-frame` (where it can reach nothing) and shows the file with PDF.js's own page viewer (`pdfjs-dist` 6.5.438): pages, a text layer for selecting, find, zoom, and links. Everything PDF.js would load comes from your build through the app: the worker and the two wasm decoders (`jbig2.wasm`, `openjpeg.wasm`) arrive with `start`, the cmaps and the standard fonts only when PDF.js asks (`host.need`). An outside link never navigates the frame: it becomes a `link` message for the app. PDF.js's own CSS is put in as a `<style>` with every picture address taken out (`tameCss`).

What is switched off, each pinned by a test that reads the source: `isEvalSupported: false`, `enableXfa: false`, `disableAutoFetch: true`, `disableStream: true`, `disableRange: true`, `useWorkerFetch: false`, no scripting manager, annotation editing off, `maxImageSize` 30 000 000 pixels, `maxCanvasPixels` 16 000 000.

The file's default export is `start(host)`, which is the contract of `fileview-frames-plugin`: the plugin builds each entry file into one script and the frame calls `start` with the host.

## What this is not

- Not the file viewer. It has no toolbar, no download, no file fetch; the app's toolbar sends it commands (zoom, fit, find, page) and reads its `state` messages.
- Not the build. The plugin `fileview-frames-plugin` builds this file, copies PDF.js's worker, wasm, cmaps and fonts from `node_modules`, and lists them with their sha256; this unit holds none of those files.
- Not a PDF editor, a form filler or a script runner: nothing in a PDF runs.
- Not tested in a real browser here. The source app proves the frame in real browsers; that script is not ported.

## How to take it

Package: `@kaigilb/gilbplatformcode-pdf-frame`. It needs `pdfjs-dist` at 6.5.438 or a later 6.x release (`^6.5.438`), and no other unit. `node scripts/peers.mjs units/pdf-frame` prints the install line:

```sh
npm install --install-links pdfjs-dist@^6.5.438 <path-to-the-library>/units/pdf-frame
```

Put `install-links=true` in your app's `.npmrc` so the unit is installed as a copy. The package ships TypeScript source; the build plugin compiles it. PDF.js 6 needs Node 22.13 or newer to build.

To show it, give `units/fileview-frames-plugin` the entry file as the viewer named `pdf`. That name is the one the plugin lists the worker, the wasm files, the cmaps and the fonts under, and the one `sealed-frame` asks for:

```ts
import path from "node:path";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const pdf = path.resolve("node_modules/@kaigilb/gilbplatformcode-pdf-frame/src/pdf.ts");

export default defineConfig({
  plugins: [fileviewFrames({ entries: { pdf } })],
});
```

```tsx
<SealedFrame viewer="pdf" bytes={file} name="report.pdf" onFail={onFail} />
```

(`SealedFrame` is `units/sealed-frame`'s component; its README has the props.) The plugin reads these from your app's own `node_modules`, so `pdfjs-dist` must be installed at your app's root: `build/pdf.worker.min.mjs`, `wasm/jbig2.wasm`, `wasm/openjpeg.wasm`, `cmaps/`, `standard_fonts/` (with its `LICENSE_FOXIT`). It also needs the four Liberation Sans faces under its `fontsDir` (the plugin's README says how).

The end-to-end viewer, `file-viewer`, which picks the right viewer for a file and draws the toolbar, comes in a later batch of this share. This unit alone is the PDF frame.

## Examples

`start` is not called by your code: the frame's bootstrap calls it with the host. A test with a fake host calls it directly:

```ts
import start from "@kaigilb/gilbplatformcode-pdf-frame";

await start(host); // opens the document, draws the pages into host.root, then sends { type: "shown", state: { page, pages, scale } }
```

## What the host must supply

- The `PdfHost` the sealed frame's bootstrap makes (`export type PdfHost` in `src/pdf.ts`): `file` (the PDF bytes), `name`, `root` (the element to draw in), `send(message)`, `assets` (with `worker`, `jbig2.wasm`, `openjpeg.wasm`), `onCmd(handler)`, and `need(name)` (asks the app for one cmap or font file, answers its bytes or null).
- The frame's CSS variables, read by name: `--paper-2` (the page background behind the pages; `#e8e8e8` when unset), `--accent` (find highlight; `#f90` when unset), `--sel` (selection colour; a blue when unset), `--page-margin`.
- The error codes it sends: `{ type: "error", code: "locked" }` for a password-protected file, `"unreadable"` for any other failure to open, `"failed"` when the worker or a decoder cannot start.
- Nothing else: no vault, no network, no origin setting, no sign-in. The unit has no host members of its own.

## Do not

- Do not turn on any option under "What this is": a test fails when one is changed. A risky PDF is the reason the frame exists.
- Do not give PDF.js a script manager, an address to fetch from, or a worker of its own: the frame has no network, and a blob worker in the opaque-origin frame must be a classic script (the plugin makes PDF.js's worker one).
- Do not open this file outside a sealed frame.

## Wrong readings

Kept as the source has them (the extraction fixes nothing); each is for the source app's owner.

- `ZOOM_STEPS` and `FIT_MAX_SCALE` are defined in `src/pdf.ts` and again, with the same values, in `office-frame-kit`'s `host.ts`: two copies, not one shared setting. A change to one does not reach the other.
- "It is tested in a real browser here." It is not: the source's proof is a real-browser script that is not ported. Here the tests read the source and check `tameCss`.
- "The safety test runs PDF.js." It does not: it reads `src/pdf.ts` as text and checks the option lines, so it catches an edit of the source, not a PDF.js release that changes what an option means. Moving to another PDF.js version needs the real-browser proof again.
- The build's licence file is incomplete (UNPROVEN: read from the plugin's source, not built here). The plugin writes only the Liberation and Foxit licence texts into `fileview-pdf-LICENSE.txt`. It does not write the cmaps (Adobe) text, the PDFium BSD text for JBIG2, the OpenJPEG BSD text, or the Mozilla notices; a consumer must ship those from `pdfjs-dist` (`cmaps/LICENSE`, `wasm/LICENSE_*`).
- "`tameCss` removes every picture." It removes the ones PDF.js's CSS points at with `url(images/...)`; a `data:` picture or a `#fragment` reference is kept on purpose.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/fileview-frames/pdf.ts` lines 1-349 to `src/pdf.ts`.
- `src/lib/fileview/pdfCss.ts` lines 1-6 to `src/pdfCss.ts`.
- Test ported to `src/`: `pdfCss.test.ts` (3). The app has no unit test of `pdf.ts`.
- No fixtures: the tests read source files and PDF.js's CSS only.

Named changes, and only these (exact before and after):

1. **Import path** (`pdf.ts` line 9): `from "../lib/fileview/pdfCss"` is `from "./pdfCss"`.
2. **Test** (`pdfCss.test.ts` line 16): `import("../../../node_modules/pdfjs-dist/web/pdf_viewer.css?raw")` is `import("pdfjs-dist/web/pdf_viewer.css?raw")`; every expectation is the app's.

With comments stripped, `pdf.ts` is token for token the app's except the one import path, and `pdfCss.ts` is the app's.

New files: `src/index.ts` (`export { default } from "./pdf"`), `src/rawImport.d.ts` (types the `?raw` import), `src/frame.test.ts` (2 tests: the default export is a function named `start` that takes the host, and the package entry hands out the same one; PDF.js is a small fake there), `src/safety.test.ts` (11: the safety options and the two pixel caps, read from the source), `src/hostAgnostic.test.ts` (10), `scripts/check-host-agnostic.mjs` (it allows imports of `./x` and PDF.js's three module names), `.npmrc`.

## Licences

- `pdfjs-dist` (the library, its viewer and its CSS) is Apache-2.0 (`pdfjs-dist/LICENSE`).
- The files the plugin copies out of `pdfjs-dist`, each with the licence file the package ships beside it:
  - `cmaps/`: Adobe Systems' licence (`cmaps/LICENSE`, "Copyright 1990-2009 Adobe Systems Incorporated", a redistribution licence with conditions); read it before shipping.
  - `standard_fonts/` Foxit `.pfb` fonts: `LICENSE_FOXIT`, "Copyright 2014 PDFium Authors", a BSD-3-Clause style text (redistribution keeps the notice; the name of Google and of contributors is not to endorse). The plugin copies this file into the build's `fileview-pdf-LICENSE.txt`.
  - `standard_fonts/` Liberation Sans `.ttf` (1.07.4): `LICENSE_LIBERATION`, GPL v2 with a font exception. The plugin does not ship these; it serves Liberation Sans 2.1.5 (SIL OFL 1.1) under their names.
  - `wasm/jbig2.wasm`: PDFium BSD-style licence (`LICENSE_JBIG2`) and Mozilla's Apache-2.0 notice (`LICENSE_PDFJS_JBIG2`).
  - `wasm/openjpeg.wasm`: OpenJPEG BSD 2-clause (`LICENSE_OPENJPEG`) and Mozilla's BSD notice (`LICENSE_PDFJS_OPENJPEG`).
- UNPROVEN: whether every file the build copies has its licence text in the build's `fileview-pdf-LICENSE.txt`. The plugin writes the Liberation and Foxit texts there; it does not write the cmaps, JBIG2 or OpenJPEG texts. A host that ships those files must add them.
