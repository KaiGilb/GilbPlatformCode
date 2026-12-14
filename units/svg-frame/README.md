Needs: svg-bound, svg-note, svg-xml-kit

# svg-frame

## What this is

Shows an SVG file inside a sealed frame, drawn to pixels by resvg-wasm in a worker (no script, no network, no browser SVG engine): bounded input, Liberation Sans fonts, 5 s and 16 M-pixel caps, and a note when parts are not drawn.

It is four source files. It runs inside the sealed frame of `sealed-frame` (where it can reach nothing):

- `src/svg.ts` is the frame side, `export default start(host)`. It makes a worker from the code the host hands in, sends it the file, shows the pixels it sends back on a `<canvas>`, and answers the app's `fit` and `zoom` commands (zoom draws the picture again at the new size). The browser's own SVG engine is never given the file.
- `src/svg.worker.ts` is the worker (a classic script). It bounds the bytes with `boundSvg` (from `svg-bound`) before the renderer sees one, takes the `requiredFeatures` attribute off (from `svg-note`), hands resvg the four Liberation Sans faces, and caps the pixels (`fitSize` from `svg-xml-kit`).
- `src/svgRender.resvg.ts` is the only file that knows resvg: the resvg-wasm 2.6.2 calls, 5 seconds per render in the frame, 16 million pixels at most, and a trap at the wasm's memory maximum answered as "too big".
- `src/svg.pixels.ts` turns resvg's premultiplied pixels back to straight ones.

When a render is slow (over `LIMIT_MS`, 5000 ms), the worker is stopped and the next render starts a new one; a worker that holds over 256 MiB after a render is stopped too. A picture that fails after one is on screen stays; a quiet line says what went wrong. What resvg does not draw (CSS it does not apply, animation, script, `foreignObject`, characters Liberation Sans lacks, other fonts) is reported by `svg-note`, a separate unit; this unit draws what resvg draws.

The file's default export is `start(host)`, which is the contract of `fileview-frames-plugin`: the plugin builds each entry file into one script and the frame calls `start` with the host.

## What this is not

- Not the file viewer. It has no toolbar, no download, no file fetch; the app's toolbar sends it commands (`fit`, `zoom`) and reads its messages (`shown`, `error`).
- Not the note about what is not drawn. `svg-note` reads the file's text and says what resvg will not draw; this unit asks it only for which font faces the file needs, and for the three lines it shows.
- Not a sanitiser and not an editor. Nothing in the file runs; resvg draws it as pixels.
- Not the build. The wasm, the worker's code and the fonts reach the frame through `fileview-frames-plugin`; this unit holds none of them.

## How to take it

Package: `@kaigilb/gilbplatformcode-svg-frame`. It needs three library units and the resvg package. `node scripts/peers.mjs units/svg-frame` prints the install line (here with `@resvg/resvg-wasm` pinned to 2.6.2, see below, where the script prints its range `^2.6.2`):

```sh
npm install --install-links @resvg/resvg-wasm@2.6.2 <path-to-the-library>/units/picture-bound <path-to-the-library>/units/svg-xml-kit <path-to-the-library>/units/svg-bound <path-to-the-library>/units/svg-note <path-to-the-library>/units/svg-frame
```

Put `install-links=true` in your app's `.npmrc` so the units are installed as copies. The package ships TypeScript source; the build plugin compiles it.

**Keep `@resvg/resvg-wasm` at exactly 2.6.2.** `picture-bound`'s JPEG walker is tied to what that version's decoder reads, and the memory-cap patch of `fileview-frames-plugin` was measured on it. The peer range is `^2.6.2`; do not move to another minor without running the tests of both units.

To show it, give `units/fileview-frames-plugin` the entry file and the worker as the viewer named `svg` (that name is the one the plugin lists the wasm and the four fonts under), and show it with `units/sealed-frame`:

```ts
import path from "node:path";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const svg = path.resolve("node_modules/@kaigilb/gilbplatformcode-svg-frame/src/svg.ts");
const svgWorker = path.resolve("node_modules/@kaigilb/gilbplatformcode-svg-frame/src/svg.worker.ts");

export default defineConfig({
  plugins: [fileviewFrames({ entries: { svg }, workers: { svg: svgWorker } })],
});
```

```tsx
<SealedFrame viewer="svg" bytes={file} name="drawing.svg" onFail={onFail} />
```

(`SealedFrame` is `units/sealed-frame`'s component; its README has the props.) The plugin also needs, in the taking app, `@resvg/resvg-wasm` at the root (it copies `node_modules/@resvg/resvg-wasm/index_bg.wasm` into the build as `resvg.wasm`, with the memory maximum set) and the four Liberation Sans faces in its `fontsDir` (see the plugin's README).

The end-to-end viewer, `file-viewer`, which picks the right viewer for a file and draws the toolbar, comes in a later batch of this share. This unit alone is the SVG frame.

## Examples

`start` is not called by your code: the frame's bootstrap calls it with the host. A test with a fake host calls it directly:

```ts
import start from "@kaigilb/gilbplatformcode-svg-frame";

await start(host); // draws the picture into host.root, then sends { type: "shown" }
```

## What the host must supply

- The `SvgHost` that the sealed frame's bootstrap makes: `file`, `name`, `root`, `send`, `assets`, `need`, `onCmd`.
  - `assets.worker`: the worker's code (the plugin builds `svg.worker.ts` as a classic script and sends it). Without it the viewer sends `{ type: "error", code: "failed" }`.
  - `assets["resvg.wasm"]`: resvg's wasm with its memory maximum set. Without it the worker answers `failed`.
  - `need(name)`: one of the four font faces by file name (`LiberationSans-Regular.ttf`, `-Bold`, `-Italic`, `-BoldItalic`), asked for only when the picture's text needs it; `null` when it does not come. A missing Regular face makes the viewer send `{ type: "error", code: "failed" }` (the text would be missing).
  - `onCmd(f)`: `fit` and `zoom` (a number below 0 steps down, any other number steps up).
- The frame's CSS variables, read by name with a default: `--paper` (`#fff`) and `--ink-soft` (`#555`).
- Nothing else: no vault, no network, no origin setting, no sign-in. The unit has no host members of its own.

## Do not

- Do not give the file to the browser's own SVG engine (an `<img>`, an `<object>`, an inline `<svg>`); the unit exists so that it never does.
- Do not skip `boundSvg` in the worker, and do not hand resvg the original bytes after it. A test pins both.
- Do not skip `dropRequiredFeatures`; resvg treats `requiredFeatures` as false, a browser as true.
- Do not raise the 5 s limit, the 16 million pixels (`MAX_PIXELS` in `svg-xml-kit`) or the memory maximum (`fileview-frames-plugin`) on their own: they are the security limits, and each has a test.
- Do not move `@resvg/resvg-wasm` off 2.6.2 (see How to take it).
- Do not open this file outside a sealed frame.

## Wrong readings

Kept as the source has them (RuleGhsKeepQuirks); each is for the source app's owner.

1. `ZOOM_STEPS` here (`0.25 … 4`, eight steps) is the same list as `file-view-image`'s and is not `office-frame-kit`'s (which has `1.25` as well). The SVG frame keeps its own list, as the app has.
2. The comments of `svgRender.resvg.ts` name the app's build files (`scripts/vite-plugin-fileview-frames.mjs`, `scripts/resvg-memory-cap.mjs`) and the tests' comments carry internal batch tags (B20, B21, B22, B23a); in this unit the plugin is `fileview-frames-plugin` and the cap is its `resvg-memory-cap`. The comments were left as they are.
3. "It is tested in a real browser here." It is not. The tests run the real resvg in Node (`svgRender.real.test.ts`, the belt) and the frame side with a fake worker and a fake canvas (`svg.test.ts`, jsdom); the app proves the frame in real browsers with scripts that are not ported.
4. "The belt reads the testers' folders." It reads `test/fixtures/belt/` (169 small files) and, if `FILEVIEW_BELT_DIRS` is set (colon-separated folders), those too. The app's version also read four folders under a machine path; that default is removed.
5. "The 5 s limit is in the worker." It is in the frame side (`createDrawer`, `LIMIT_MS`): the worker cannot stop itself, so the frame stops it.
6. "A picture over 16 million pixels is cut off." It is drawn with fewer pixels: `fitSize` shrinks the pixel count to the cap, and the screen size stays the picture's own.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/fileview-frames/svg.ts` lines 1-224 to `src/svg.ts`.
- `src/fileview-frames/svg.worker.ts` lines 1-68 to `src/svg.worker.ts`.
- `src/fileview-frames/svg.pixels.ts` lines 1-15 to `src/svg.pixels.ts`.
- `src/fileview-frames/svgRender.resvg.ts` lines 1-120 to `src/svgRender.resvg.ts`.
- `src/fileview-frames/svgTrap.testkit.ts` lines 1-19 to `test/svgTrap.testkit.ts` (it is a test helper, so it sits with the tests and not in the shipped `src/`).
- `src/fileview-frames/notices/resvg-MPL-2.0.txt` to `notices/resvg-MPL-2.0.txt` (byte-identical; it ships, see Licences).
- Tests to `src/`: `svg.test.ts` (23), `svg.worker.test.ts` (7), `svg.worker.fresh.test.ts` (1), `svg.worker.trap.test.ts` (1), `svg.pixels.test.ts` (8), `svgRender.real.test.ts` (27), `svgRender.trap.test.ts` (2), and `src/lib/fileview/svgBounds.belt.test.ts` (10; in the app it sits with `svgBounds.ts`, moved here from `svg-bound` because it is the end-to-end belt).
- Test helpers: `src/lib/fileview/plainShapes.testkit.ts` to `test/plainShapes.testkit.ts` (the belt test's shapes; the same file as `picture-bound`'s, whose comments have lost the app's internal tags) and `scripts/meter/fileview-belt-render.mjs` to `test/belt-render.mjs` (the belt's child process).
- Fixtures: `src/lib/fileview/__fixtures__/belt/` (169 files, byte-identical) to `test/fixtures/belt/`; five of them are also in `svg-bound`'s tests. The bmp and heic pictures are not used by the belt test and are not copied. The four Liberation Sans 2.1.5 faces and their `LICENSE` from the app's `vendor/fonts/liberation-2.1.5/` to `test/fixtures/fonts/` (tests only; they are not in the package).

Copied by script; a diff with comments stripped shows only the named changes.

Named changes, and only these:

1. **Import paths** (the order is the app's):
   - `svg.ts` lines 6, 7, 8: `"../lib/fileview/svgFaces"` and `"../lib/fileview/svgWords"` are `"@kaigilb/gilbplatformcode-svg-note"`; `"../lib/fileview/svgSize"` is `"@kaigilb/gilbplatformcode-svg-xml-kit"`.
   - `svg.worker.ts` lines 5-8: `"../lib/fileview/svgBounds"` is `"@kaigilb/gilbplatformcode-svg-bound"`; `"../lib/fileview/svgFaces"` and `"../lib/fileview/svgRequiredFeatures"` are `"@kaigilb/gilbplatformcode-svg-note"`; `"../lib/fileview/svgSize"` is `"@kaigilb/gilbplatformcode-svg-xml-kit"`.
   - `svgRender.resvg.ts` line 7: `"../lib/fileview/svgSize"` is `"@kaigilb/gilbplatformcode-svg-xml-kit"`.
   - `svgTrap.testkit.ts` line 5: `"../../scripts/resvg-memory-cap.mjs"` is `"@kaigilb/gilbplatformcode-fileview-frames-plugin/resvg-memory-cap"` (a devDependency; the plugin exports `capMemory` on that subpath).
2. **Tests** (the same inputs and expectations, each change named):
   - The imports of `../lib/fileview/svgSize`, `svgCss`, `svgRequiredFeatures`, `svgText` and `../../scripts/resvg-memory-cap.mjs` name the packages above, as in the source files.
   - The tests that read the testkit import it from `../test/svgTrap.testkit` (the testkit moved to `test/`).
   - The fonts are read from `test/fixtures/fonts/` where they were read from `vendor/fonts/liberation-2.1.5/`, and the root the tests read files from is the unit folder (`path.resolve(__dirname, "..")`) where it was the app's root (`"../.."`). This is in `svgRender.real.test.ts`, `svg.worker.trap.test.ts`, `svg.worker.fresh.test.ts` and `svgTrap.testkit.ts`.
   - `svgBounds.belt.test.ts`: the imports of `./plainImage`, `./plainShapes.testkit` and `./svgBounds` are `@kaigilb/gilbplatformcode-picture-bound`, `../test/plainShapes.testkit` and `@kaigilb/gilbplatformcode-svg-bound`; the machine path `BASE` and the default list of four tester folders are removed (the default is no folder); the fixtures are read from `../test/fixtures/belt`; the child script is `../test/belt-render.mjs`; the label of a fixture is still `__fixtures__/belt/<name>`.
   - `test/belt-render.mjs`: `ROOT` is the unit folder (`".."`) where it was the app's root (`"../.."`), so it reads `node_modules/@resvg/resvg-wasm` of the unit.
3. **Environment of the tests.** The app runs every test file in jsdom with a setup file and `globals: true`; here `vitest.config.ts` sets `environment: "jsdom"` and no setup file. The files the app marks `@vitest-environment node` keep that line.
4. With comments stripped, the four source files are token for token the app's except the import lines named above (`svg.ts` 3 changed tokens, `svg.worker.ts` 4, `svgRender.resvg.ts` 1, `svg.pixels.ts` none).

New files: `src/index.ts` (`export { default } from "./svg"`), `src/frame.test.ts` (2 tests: the default export is a function named `start` that takes the host, and the package entry hands out the same one), `src/hostAgnostic.test.ts` (10), `src/svg.worker.guards.test.ts` (3), `scripts/check-host-agnostic.mjs` (it allows imports of `./x` files, `@resvg/resvg-wasm`, and the three peer packages), `vitest.config.ts`, `.npmrc`.

## Tests

`npx vitest run`: 326 tests in 11 files, with vitest 2.1.9 and jsdom 25. Ported 311 (the app's 79 `it` blocks, 311 once `it.each` rows are counted: `svg` 23, `svg.worker` 7, `svg.worker.fresh` 1, `svg.worker.trap` 1, `svg.pixels` 8, `svgRender.real` 55, `svgRender.trap` 2, the belt 214); added 15 (`frame.test.ts` 2, `hostAgnostic.test.ts` 10, `svg.worker.guards.test.ts` 3: what the renderer is handed after `dropRequiredFeatures` and after `boundSvg` opens a gzip, and the limits pinned by number; the app's tests did not kill a worker that skipped `dropRequiredFeatures`, or a pixel cap of 32 million without a crash).

## Licences

- **resvg (`@resvg/resvg-wasm` 2.6.2) is MPL-2.0, and its wasm is MODIFIED at build** by `fileview-frames-plugin` (`capMemory` sets the memory maximum to 14336 pages). A consumer that uses this viewer ships `notices/resvg-MPL-2.0.txt` (the MPL-2.0 text, in this package's `files`; copy it to `src/fileview-frames/notices/resvg-MPL-2.0.txt` under the Vite root, where the plugin reads it) and the plugin's `modificationNotice()` (the plugin writes both into `assets/fileview-svg-LICENSE.txt`; do not filter that file out of the build). MPL-2.0 section 3.2 asks that the source form of the covered code be available and that the notice stay with it.
- **Liberation Sans 2.1.5** is SIL Open Font License 1.1. The four faces in `test/fixtures/fonts/` are the unmodified files, for the tests only; they are not in the package. The plugin copies the faces into the build with their `LICENSE`.
