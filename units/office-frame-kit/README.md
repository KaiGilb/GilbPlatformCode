# office-frame-kit

## What this is

The shared base of the sealed-frame Office viewers: the host contract, a resolver that lets the viewer fetch only the files it was handed (Worker, XHR, WebSocket and EventSource refused), a zip pre-pass that caps what a document may unpack, and the scrolling frame that Word and PowerPoint share.

It is a kit, not a viewer: it draws nothing itself. The three viewers that sit on it are `word-frame`, `powerpoint-frame` and `excel-frame`; each is one file that runs inside the sealed frame of `sealed-frame` and shows its document with `@silurus/ooxml` (a wasm parser). The kit holds what the three have in common:

- `host.ts`: the `OfficeHost` type (what the frame's bootstrap hands a viewer), `classifyOfficeError` (the library's error code to one of `locked`, `unreadable`, `too-big`, `failed`; anything not recognised is `unreadable`), `nextZoom`, `cappedFit`, `ZOOM_STEPS`, `FIT_MAX_SCALE` (1.5) and `STATE_EVERY_MS` (100).
- `resolver.ts`: `createResolver(scope)`. It puts a recording `Blob`, a `fetch` that answers only for addresses on a list, and a `Worker` that runs only code the library itself made as a blob (as a classic worker, with a first line that closes fetch to the same list and removes XHR, WebSocket, EventSource, importScripts and WebTransport). `XMLHttpRequest`, `WebSocket`, `EventSource` and `sendBeacon` are refused in the window too. `workerPrologue(allowed)` makes that first line.
- `shim.ts`: `export const resolver = createResolver(globalThis)`. It must be the FIRST import of a viewer, because the library makes an inline-worker `Blob` when it loads and the resolver has to be on the window before that.
- `prepass.ts`: `prepass(data)` reads only the first bytes of each picture under `word/media/`, `xl/media/` and `ppt/media/`, and replaces one a browser cannot decode by a small gray PNG under the same name. An archive that declares more than `MAX_UNZIPPED_BYTES` (400 MiB) once unzipped is `tooBig`; one over `MAX_REWRITE_BYTES` (256 MiB) is not rewritten. At most `MAX_PICTURES_SNIFFED` (5000) pictures are looked at.
- `scrollFrame.ts`: `runScrollFrame(host, spec)` runs the whole frame for a silurus scroll viewer (all pages or slides under each other): it opens the file through `prepass`, hands the parser's wasm to the library by the resolver's address, fits the width on first view, sends `shown` and `state` messages, answers the commands `zoom`, `fit`, `find`, `findNext`, `findPrev`, `findClose` and the scroll command named by `spec.noun` (`page` or `slide`), and sends an outside link to the app as a `link` message instead of opening a window. `guardLinkClick` is the same link guard, which Excel uses too.

## What this is not

- Not a viewer: it holds no silurus code. A viewer names its library class in a `ScrollSpec` and gives it to `runScrollFrame`.
- Not the sealed frame. The frame, its CSP, its message protocol and its watchdog are `sealed-frame`; the kit runs inside it and is the second wall, not the first.
- Not a sanitiser or a virus check. The pre-pass replaces pictures that cannot be drawn and caps size; it does not look at macros or links. Nothing in a document runs, because silurus has no macro engine.
- Not the build. The plugin that turns a viewer into one script for the frame is `fileview-frames-plugin`.

## How to take it

Package: `@kaigilb/gilbplatformcode-office-frame-kit`. The kit needs `fflate` (the pre-pass unzips with it). `node scripts/peers.mjs units/office-frame-kit` prints the install line:

```sh
npm install --install-links fflate@^0.8.4 <path-to-the-library>/units/office-frame-kit
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

The package ships TypeScript source (`src/`); your bundler compiles it. The export map names each file the viewers import: `.` (host, resolver and pre-pass; not the shim or the scrolling frame), `./host`, `./shim`, `./resolver`, `./prepass`, `./scrollFrame` and `./package.json`. `.` leaves out `shim` and `scrollFrame` on purpose: loading `shim` patches `Blob` and `Worker` on the global object, and `scrollFrame` loads it.

Install a viewer (`word-frame`, `powerpoint-frame`, `excel-frame`) and the kit comes with it; you rarely take the kit alone. To write a viewer of your own on the kit, the first import is the shim:

```ts
import "@kaigilb/gilbplatformcode-office-frame-kit/shim";
import { SomeScrollViewer } from "some-silurus-viewer";
import { runScrollFrame, type ScrollSpec } from "@kaigilb/gilbplatformcode-office-frame-kit/scrollFrame";
import type { OfficeHost } from "@kaigilb/gilbplatformcode-office-frame-kit/host";
```

## Examples

The three viewers are the examples; `word-frame/src/word.ts` is 48 lines and is the smallest. The pieces alone:

```ts
import { classifyOfficeError, nextZoom } from "@kaigilb/gilbplatformcode-office-frame-kit/host";
import { prepass } from "@kaigilb/gilbplatformcode-office-frame-kit/prepass";

classifyOfficeError({ code: "encrypted" }); // "locked"
nextZoom(1, 1); // 1.25
const { data, replaced, skipped, tooBig } = prepass(arrayBuffer); // data: the file to give the library
```

## What the host must supply

- The `OfficeHost` object, from the frame's bootstrap (`sealed-frame` makes it): `file` (the document's bytes), `name`, `root` (the element to draw in), `send(message)`, `assets` (the files the build listed for this viewer, by name; the parser's wasm is one), `theme` and `onTheme`, `onCmd(handler)` (the app's toolbar commands), `need(name)` (a file the frame asks for later).
- A window with `Blob`, `URL.createObjectURL`, `fetch`, `Worker` (the resolver wraps them), `ResizeObserver` and `document`: a frame, not Node.
- Nothing else: no vault, no network, no sign-in.

## Do not

- Do not import the shim after the library. The library makes its worker `Blob` when it loads; the shim must patch `Blob` first.
- Do not widen the resolver's list. Only files on the viewer's own asset list are fetched; a worker gets the same list.
- Do not install two copies of the kit: the shim patches the global `Blob` once, and a second copy would make a second resolver, with its own list, over the first copy's patched `Blob`.
- Do not use the kit to open a file outside a sealed frame. Its walls are the second wall.

## Wrong readings

Kept as the app has them (a defect found while extracting is listed, not fixed):

- `MAX_REWRITE_BYTES` (256 MiB) is declared twice: in `prepass.ts` and in `excel-frame`'s `xlsxSheets.ts`. Same value, two copies.
- `ZOOM_STEPS` and `FIT_MAX_SCALE` in `host.ts` repeat the numbers other viewers of the app keep in their own files (the PDF viewer and the picture viewers).
- `classifyOfficeError` never answers `failed`; that code is sent by `runScrollFrame` itself when the viewer's wasm did not arrive.
- `prepass.ts` has a doc comment ("An archive that declares more than this is not rewritten.") above `SLICE` that belongs to `MAX_REWRITE_BYTES` below it.
- `excel-frame` does not use `runScrollFrame`: it has its own `prepare` that repeats the kit's (style, wasm address, `window.open` turned into a `link` message, mount). The two are not shared.
- `host.ts`'s header says "Word now, Excel and PowerPoint next": the three exist; the sentence is the source's.
- "A picture the pre-pass cannot read is a bad file." It is replaced by a gray box and the rest opens. A zip that is cut off, or not a zip, is returned as it was.
- The pre-pass tests run in Node here; the app ran them under jsdom as its default. They use only `fflate`, `TextDecoder` and `atob`.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/fileview-frames/office/host.ts` lines 1-48 to `src/host.ts`.
- `src/fileview-frames/office/shim.ts` lines 1-5 to `src/shim.ts`.
- `src/fileview-frames/office/resolver.ts` lines 1-144 to `src/resolver.ts`.
- `src/fileview-frames/office/prepass.ts` lines 1-178 to `src/prepass.ts`.
- `src/fileview-frames/office/scrollFrame.ts` lines 1-280 to `src/scrollFrame.ts`.
- Tests ported whole to `src/`: `host.test.ts` (3), `resolver.test.ts` (7), `prepass.test.ts` (7).

Copied by script. Named changes: none to the code. The five files are byte for byte the app's. No fixtures: every test builds its zips and fakes in memory.

New files: `src/index.ts`, `src/exports.test.ts` (3 tests: the entry's names, the export map, every name points at a file), `src/limits.test.ts` (3 tests: the pre-pass's default limits, 400 MiB unzipped, 256 MiB to rewrite and 5000 pictures, pinned at their edges; the app's tests give `prepass` a small limit of their own, so a doubled default survived them), `src/hostAgnostic.test.ts` (10), `scripts/check-host-agnostic.mjs` (it allows imports of `./x` and `fflate`).

The resolver's refusal of an address that is not on its list is pinned by the ported `resolver.test.ts` ("fetches only an address on the list; any other address is refused and never reaches the real fetch" and the three after it); nothing was added for it.

## Licences

`fflate` is MIT. The kit's own code is the app's, shared under this repository's terms.
