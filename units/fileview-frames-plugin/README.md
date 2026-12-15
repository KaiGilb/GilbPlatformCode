# fileview-frames-plugin

## What this is

A Vite plugin that builds each file viewer into one self-contained script for a sealed frame, packs its wasm, worker and font files with their sha256, caps resvg's wasm memory, and serves the list as the module `virtual:fileview-frames`.

It runs in Node, as part of the build. It is the build side of the sealed frame: the unit `sealed-frame` reads the module this plugin supplies (its declaration is `src/virtual-fileview-frames.d.ts` there), fetches one viewer's files by address, checks each one's sha256, and runs the viewer's code inside the frame.

- `fileviewFrames(options?)` returns the Vite plugin, named `fileview-frames`. With no options it behaves as the source app's plugin did.
- **Each viewer is one file.** Every entry (`<viewer>.ts`) is bundled by a nested Vite build in library mode with `rolldownOptions.output.codeSplitting: false` to ONE ES module, with no second chunk, no CSS file and no import left outside it (the build throws when it is anything else). It is emitted as `assets/fileview-<viewer>-<10 hex of sha256>.js`.
- **A worker is a classic script.** A viewer's `<viewer>.worker.ts` is built as an IIFE (a blob worker in an opaque-origin frame cannot be a module worker). PDF.js's own worker has its `import.meta.url` and its final `export` taken out (`classicWorkerFromModule`).
- **Copied files carry their hash.** The tables `STATIC_FILES` (wasm and the PDF worker, sent with `start`), `LAZY_DIRS` (the PDF cmaps and standard fonts, the four Liberation Sans faces: sent only when the frame asks, listed in one `lazy.json`) and `NOTICE_FILES` (licence texts shipped beside the files, never fetched) name what is copied from `node_modules` and the fonts folder. Each file is emitted with the first 10 hex of its own sha256 in its name, and the module lists the full sha256.
- **resvg's wasm gets a memory maximum.** `capMemory(wasmBytes, RESVG_MEMORY_MAX_PAGES)` rewrites the one memory section: minimum 23 pages, maximum 14336 pages (896 MiB). Nothing else in the file changes. Past the maximum the wasm traps and the viewer says the picture is too big.
- **The virtual module** `virtual:fileview-frames` exports `FRAMES`: viewer name to `{ js: { url, sha256 }, assets: { <name>: { url, sha256 } }, lazy: { url, sha256 } | null }`. In dev (and under vitest) the addresses are the dev server's `<base>@fileview/...` with `sha256: null`, and a middleware builds each file on first request and again after a change.
- `resvg-memory-cap` is also exported alone: `capMemory`, `memoryOf`, `sections`, `modificationNotice`, `capMemorySource`, `RESVG_MEMORY_MAX_PAGES`.

## What this is not

- Not the viewers. It holds no PDF, Word, Markdown, Excel, PowerPoint or SVG code; the entries come from your app or from installed viewer packages (later units).
- Not the frame. Sandboxing, the message protocol and the loader are `sealed-frame`.
- Not the licences page. The plugin tells a callback which files it put in the browser (`onBrowserFiles`); what a host does with that list (the app's "Open-source licences" page) is the host's, and a later unit.
- Not a Vite 5, 6 or 7 plugin. It needs Vite 8 (`rolldownOptions`).

## How to take it

Package: `@kaigilb/gilbplatformcode-fileview-frames-plugin`. Run `node scripts/peers.mjs units/fileview-frames-plugin` in the library; it prints the full install line:

```
npm install --install-links vite@^8.1.1 <path-to-the-library>/units/fileview-frames-plugin
```

Put `install-links=true` in your `.npmrc`, so the unit is installed as a copy.

**Vite 8.** The nested build sets `rolldownOptions`, which Vite 8 has and earlier Vites do not. The unit declares `vite` `^8.1.1` as a peer. Vite 8 needs Node 20.19 or newer, or 22.12 or newer.

**The packages the copied files come from.** The tables name files under `node_modules` by path, so the host app installs them at its own root: `@resvg/resvg-wasm` 2.6.2 (the SVG viewer's wasm), `pdfjs-dist` 6.5.438 (the PDF worker, its two wasm decoders, the cmaps and the Foxit fonts; PDF.js 6 needs Node 22.13 or newer), `@silurus/ooxml` 0.91.2 (the Word, Excel and PowerPoint parsers' wasm). The unit holds them as devDependencies at those exact versions, as the source app had them.

**`?raw`.** A viewer entry may import text with `?raw` (the PDF viewer imports PDF.js's CSS that way). Vite does this itself in the nested build. `sealed-frame` also needs `?raw` for its own six scripts; both are met by Vite with nothing to configure.

**The module's type.** Add the declaration that `sealed-frame` ships (`src/virtual-fileview-frames.d.ts`) to your `vite-env.d.ts`, or copy it.

**The one `vite.config.ts` line, as the source app had it** (viewers in `src/fileview-frames`, fonts in `vendor/fonts/liberation-2.1.5/`):

```ts
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

export default defineConfig({
  plugins: [fileviewFrames()],
});
```

**With the viewers installed as packages** (these packages come in later batches of the share; the names are the planned ones, and `entries` takes an absolute path to each viewer's entry file):

```ts
import path from "node:path";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const pkg = (name: string, file: string) => path.resolve("node_modules/@kaigilb", name, file);

export default defineConfig({
  plugins: [
    fileviewFrames({
      entries: { pdf: pkg("gilbplatformcode-pdf-frame", "src/pdf.ts"), svg: pkg("gilbplatformcode-svg-frame", "src/svg.ts") },
      workers: { svg: pkg("gilbplatformcode-svg-frame", "src/svg.worker.ts") },
      fontsDir: "vendor/fonts/liberation-2.1.5/",
      onBrowserFiles: (files) => licences.note(files),
    }),
  ],
});
```

Put the plugin before the plugin that lists the build's files (an artefact manifest), so the manifest sees what the plugin emits.

## Examples

Options (all optional; `fileviewFrames()` is the app's behaviour):

| Option | Type and default | What it does |
| --- | --- | --- |
| `framesDir` | `string`, `"src/fileview-frames"` | Where `<viewer>.ts` entries and `<viewer>.worker.ts` workers are looked for, relative to the Vite root. Also the folder whose changes the dev server answers by building again. |
| `entries` | `{ [viewer]: absolutePath }`, none | The viewer entries, used INSTEAD of scanning `framesDir`. A viewer's name is the key. |
| `workers` | `{ [viewer]: absolutePath }`, none | The worker entries, used INSTEAD of looking for `<viewer>.worker.ts`. A viewer not in the object has no worker. When `workers` is absent the worker is looked for in `framesDir`, also when `entries` is given. |
| `fontsDir` | `string`, `"vendor/fonts/liberation-2.1.5/"` | Where the four `LiberationSans-{Regular,Bold,Italic,BoldItalic}.ttf` files and the folder's `LICENSE` are read, relative to the Vite root. A missing closing slash is added. |
| `onBrowserFiles` | `(files: string[]) => unknown`, none | Called in a production build (never in dev). When absent, nothing is noted. See "What the host must supply". |

Changed exported functions of `src/vite-plugin-fileview-frames.mjs` (each new parameter is last, with the default of the app, so a call as in the app is unchanged):

| Function | Before | After |
| --- | --- | --- |
| `fileviewFrames` | `fileviewFrames()` | `fileviewFrames(options = {})` |
| `listFrameEntries` | `(root)` | `(root, framesDir = FRAMES_DIR, entries = null)` |
| `workerEntry` | `(root, viewer)` | `(root, viewer, framesDir = FRAMES_DIR, workers = null)` |
| `lazyFiles` | `(root, viewer)` | `(root, viewer, fontsDir = LIBERATION_DIR)` |
| `buildFrameEntry` | `(root, entry, mode = "production", format = "es")` | `(root, entry, mode = "production", format = "es", onBrowserFiles = undefined)` |

New exports: `liberationFiles(dir)`, `noticeFiles(dir)`, `lazyDirs(dir)`. They are the three tables as functions of the fonts folder; `LIBERATION_FILES`, `NOTICE_FILES` and `LAZY_DIRS` are still exported and are these functions called with the default folder. Unchanged: `classicWorkerFromModule`, `noticeText`, `staticBytes`, `STATIC_FILES`, `FRAMES_DIR`, and the whole of `resvg-memory-cap`.

## What the host must supply

- The viewer entries (`framesDir` or `entries`) and, if a viewer has one, its worker. Nothing else in the viewer code is the plugin's.
- `src/fileview-frames/notices/resvg-MPL-2.0.txt` under the Vite root: the MPL-2.0 text. `NOTICE_FILES` reads it by this fixed path whatever `framesDir` is (see "Wrong readings").
- The fonts folder (`fontsDir`): the four Liberation Sans faces and the OFL `LICENSE`.
- The packages in `node_modules` named under "How to take it".
- `onBrowserFiles`, the one host member. It replaces the source app's `noteBrowserFiles` from `scripts/licences-collect.mjs`, at its three places in `scripts/vite-plugin-fileview-frames.mjs` (the source commit below):
  - line 19, the import: removed;
  - line 163, `noteChunk`: `noteBrowserFiles(chunk.moduleIds ?? Object.keys(chunk.modules ?? {}))` becomes `onBrowserFiles?.(...)` with the same argument (called from `buildFrameEntry`, line 152, in a production build only, with the module ids of the chunk the viewer or its worker was built into);
  - line 231, in the function that emits a viewer: `noteBrowserFiles(Object.values(STATIC_FILES[viewer] ?? {}).concat((LAZY_DIRS[viewer] ?? []).map((d) => d.dir + "/")))` becomes `onBrowserFiles?.(...)` with the same argument (the viewer's copied files, and its lazy folders each with a closing slash).

  The app's `noteBrowserFiles` took one argument, a list of strings; so does the callback. When the callback is absent the call is not made.

## Licences

- **resvg (`@resvg/resvg-wasm`) is MPL-2.0, and this plugin MODIFIES its wasm.** `capMemory` changes one section of the file (the memory maximum). MPL-2.0 asks that the change be stated and its source be available. `modificationNotice()` returns the statement, and prints the whole of `capMemory` after it; the plugin writes it, with the MPL text, into `assets/fileview-svg-LICENSE.txt` beside the wasm. A consumer MUST ship that file with the wasm (the build emits it; do not filter it out), and MUST supply the MPL-2.0 text (`src/fileview-frames/notices/resvg-MPL-2.0.txt`). A consumer that does not use the SVG viewer's wasm does not take the modification.
- **Liberation Sans 2.1.5** is SIL Open Font License 1.1. The plugin copies the four faces and the folder's `LICENSE` into the build (`assets/fileview-svg-LICENSE.txt` and `assets/fileview-pdf-LICENSE.txt`). The fonts in `test/fixtures/fonts/` are the same unmodified files, for the tests only; they are not in the package (`files` is `src`).
- **The Foxit fonts** (from `pdfjs-dist`) have their own licence: the plugin copies `node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT` into `assets/fileview-pdf-LICENSE.txt`.

## Do not

- Do not turn on code splitting for the nested build. A second chunk is a file the frame cannot fetch: the build throws, and a test pins it.
- Do not change `RESVG_MEMORY_MAX_PAGES` (14336) without the render limits that go with it; it is a security limit, and a test pins it.
- Do not give a viewer a name with a dot when scanning: `svg.worker.ts` and `excel.test.ts` are parts or tests, not viewers.
- Do not serve the emitted files with another hash name: the frame accepts a file only when its sha256 matches the list.
- Do not use the plugin without shipping the licence files it emits.

## Wrong readings

Kept as the source has them (RuleGhsKeepQuirks); each is for the source app's owner.

1. `modificationNotice()` begins "CHANGED BY GILBAPP": the notice names the source app, and a consumer ships it as it is. Its text also says "scripts/resvg-memory-cap.mjs" (and the header comment of that file names `scripts/licences-collect.mjs`); in this unit the file is `src/resvg-memory-cap.mjs`. The notice describes the function by reading its own file, so the text printed is right; the path in the sentence is not.
2. `NOTICE_FILES` reads the MPL text from the fixed path `src/fileview-frames/notices/resvg-MPL-2.0.txt` whatever `framesDir` is, and the licence line paths are `<fontsDir>LICENSE` and `node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT`.
3. `STATIC_FILES`, `NOTICE_FILES` and `LAZY_DIRS` are tables of five viewer names (`svg`, `pdf`, `word`, `excel`, `powerpoint`), with paths from the Vite root. A viewer with another name gets its code and its worker and no other file.
4. In dev, the watcher clears the built files when a file under `framesDir` or under `src/lib/fileview/` changes. The second folder is the source app's; entries outside `framesDir` (installed packages) are not watched.
5. `fontsDir` and `framesDir` are joined to the Vite root with `path.join`, so an absolute path is not read as absolute; `entries` and `workers` take absolute paths.
6. Under vitest (`process.env.VITEST` set) a build emits nothing and the module lists dev addresses.
7. `hashedName` gives a copied file the extension `.js` when it ended in `.mjs`, and turns every character of its base name outside `A-Za-z0-9_-` into `_`; two files that differ only in such characters would get the same name if their bytes were the same.
8. `lazyFiles` skips a folder that does not exist without saying so, so a wrong `fontsDir` gives a viewer with no `lazy` list, not an error. A missing `LICENSE` in it is an error (`noticeText` reads it) at build time.

## Where it came from

The GilbApp file viewer's build plugin, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `scripts/vite-plugin-fileview-frames.mjs` (lines 1 to 385) to `src/vite-plugin-fileview-frames.mjs`.
- `scripts/resvg-memory-cap.mjs` (1 to 156) to `src/resvg-memory-cap.mjs`; `scripts/resvg-memory-cap.d.mts` (1 to 6) to `src/resvg-memory-cap.d.mts`. Both are byte-identical to the source.
- Tests: `scripts/vite-plugin-fileview-frames.test.mjs`, `scripts/vite-plugin-fileview-frames.test.ts`, `scripts/resvg-memory-cap.test.mjs`, to `src/`.

Copied by script; a diff with comments stripped shows only the named changes.

Named changes to `vite-plugin-fileview-frames.mjs`, and only these:

1. **The host seam (options).** `fileviewFrames()` becomes `fileviewFrames(options = {})` with `framesDir`, `entries`, `workers`, `fontsDir`, `onBrowserFiles`; the options reach the functions in the table above and the internal functions that call them, through the plugin's `env` object. `FRAMES_DIR` and `LIBERATION_DIR` stay as the defaults. The three tables that name the fonts folder (`LIBERATION_FILES`, `NOTICE_FILES`, `LAZY_DIRS`) become `liberationFiles(dir)`, `noticeFiles(dir)`, `lazyDirs(dir)` with the same bodies (`LIBERATION_DIR` read as `dir`), and the old names are those functions called with the default.
2. **No licences script.** The import of `noteBrowserFiles` from `./licences-collect.mjs` (line 19) is removed; its two calls become `onBrowserFiles?.(...)` (lines 163 and 231).
3. **The app's name in two texts.** The first line of the SVG viewer's licence file, `"GilbApp SVG viewer: licences of ..."`, becomes `"SVG viewer: licences of ..."`; the PDF viewer's, `"GilbApp PDF viewer: ..."`, becomes `"PDF viewer: ..."` (host-agnostic; the rest of both lines is as it was).

`./resvg-memory-cap.mjs` stays a relative import; both files are in this unit.

New files: `src/index.mjs`, `src/index.d.mts`, `src/vite-plugin-fileview-frames.d.mts` (types only), `src/options.test.mjs`, `src/types.test.ts`, `test/appRoot.mjs`, `test/fixtures/frames/` (made-up viewer entries), `test/fixtures/fonts/` (Liberation Sans 2.1.5, OFL), `scripts/check-host-agnostic.mjs`.

## Tests

`npx vitest run`: 49 tests in 5 files, with Vite 8.1.4 and vitest 4.1.10.

- **Ported** (the app's three test files): `resvg-memory-cap.test.mjs` 12, `vite-plugin-fileview-frames.test.mjs` 9, `vite-plugin-fileview-frames.test.ts` 4. The expectations are the app's. They read the app's real viewers; here a made-up app folder is made per test file (`test/appRoot.mjs`: the fixtures copied to `src/fileview-frames/` and `vendor/fonts/liberation-2.1.5/`, links to the real `@resvg/resvg-wasm`, `pdfjs-dist` and `@silurus/ooxml`). The fixture entries import nothing, except `word.ts`, which imports silurus's real Word viewer. Changes in the ported tests, and only these: the folder the tests run in; `scripts/resvg-memory-cap.mjs` read as `src/resvg-memory-cap.mjs`; "builds each viewer to one self-contained module" expects more than 20 characters, not 1000 (the fixtures are tiny); the Liberation path check looks at the path under the root (the root is itself under `node_modules`); two type edits for this unit's `tsconfig.json` (a cast on `load`, a tuple type). To be ported again with the real viewers when they are units: the real-viewer builds (markdown worker, the PDF viewer with `?raw` CSS, the SVG viewer).
- **Added** (`options.test.mjs` 23, `types.test.ts` 1): no options is the app's behaviour (the same entries, the same virtual module in dev and in a build, the same emitted names); each of `framesDir`, `entries`, `workers`, `fontsDir`, `onBrowserFiles` with and without, in a build and on the dev server; the build settings pinned (`codeSplitting: false`, `RESVG_MEMORY_MAX_PAGES === 14336`, sha256, classic workers); the plugin is assignable to Vite's `Plugin`.
- **Left out:** none of the three files.
