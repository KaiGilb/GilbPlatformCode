Needs: office-frame-kit

# excel-frame

## What this is

Shows an Excel (.xlsx) file inside a sealed frame: sheet tabs, oversize or broken sheets replaced by a blank with a note, no network.

It is two files: `src/excel.ts` (449 lines) and `src/xlsxSheets.ts` (190 lines). It runs inside the sealed frame of `sealed-frame` (where it can reach nothing) and shows the workbook with silurus's `XlsxViewer` from `@silurus/ooxml` 0.91.2: the grid drawn on canvas, silurus's own sheet tabs and its own Find. Nothing in a workbook runs: silurus has no macro engine (an `.xlsm` shows its cells as stored), and a formula is shown by its stored result, never calculated or fetched. The grid's chrome takes the app's colours through silurus's own `--ooxml-xlsx-chrome-*` variables, so it follows light and dark. No web font is ever asked for. An outside link never navigates the frame: it becomes a `link` message for the app.

A sheet over silurus's limits (`SHEET_LIMITS`: 1,048,576 rows, 2,000,000 cells, 256 MiB owned text, 512 MiB JSON) is not drawn. silurus stops reading after such a sheet, so `xlsxSheets.ts` finds the sheet first (counting rows and cells as its XML streams past, keeping nothing) and the file silurus gets has it replaced by an empty sheet of the same name; a line over it says `TOO_BIG_SHEET` ("This sheet is too big to show here.") when the refusal is a size limit, and `BAD_SHEET` ("The app can't show this sheet.") for any other refusal of a sheet after the workbook is open, with Download, and the other sheet tabs stay usable. The viewer is made again at most 6 times for that. The pre-pass, the resolver, the zoom steps and the link guard are `office-frame-kit`'s.

The file's default export is `start(host)`, which is the contract of `fileview-frames-plugin`: the plugin builds each entry file into one script and the frame calls `start` with the host.

## What this is not

- Not the file viewer. It has no toolbar, no download, no file fetch; the app's toolbar sends it commands (previous and next sheet, zoom, find) and reads its `state` messages.
- Not a parser. The parsing is `@silurus/ooxml`'s wasm, which the build lists as `xlsx_parser_bg.wasm` and the frame hands in with `start`.
- Not a spreadsheet: no editing, no formula calculation, no macros, no charts made here (silurus draws what it draws).
- Not for legacy `.xls` files. Any library error code the kit does not know, `legacy-binary-format` among them, is shown as an unreadable file.

## How to take it

Package: `@kaigilb/gilbplatformcode-excel-frame`. It needs `office-frame-kit`, `@silurus/ooxml` and `fflate`. `node scripts/peers.mjs units/excel-frame` prints the install line:

```sh
npm install --install-links @silurus/ooxml@^0.91.2 fflate@^0.8.4 <path-to-the-library>/units/office-frame-kit <path-to-the-library>/units/excel-frame
```

Put `install-links=true` in your app's `.npmrc` so the units are installed as copies. The package ships TypeScript source; the build plugin compiles it.

To show it, give `units/fileview-frames-plugin` the entry file as the viewer named `excel` (that name is the one the plugin lists the wasm file under), and show it with `units/sealed-frame`:

```ts
import path from "node:path";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const excel = path.resolve("node_modules/@kaigilb/gilbplatformcode-excel-frame/src/excel.ts");

export default defineConfig({
  plugins: [fileviewFrames({ entries: { excel } })],
});
```

```tsx
<SealedFrame viewer="excel" bytes={file} name="book.xlsx" onFail={onFail} />
```

(`SealedFrame` is `units/sealed-frame`'s component; its README has the props.) The plugin also needs `@silurus/ooxml` at the app's root, because it copies `node_modules/@silurus/ooxml/dist/xlsx_parser_bg.wasm` into the build and sends it to the frame by its sha256.

The end-to-end viewer, `file-viewer`, which picks the right viewer for a file and draws the toolbar, comes in a later batch of this share. This unit alone is the Excel frame.

## Examples

`start` is not called by your code: the frame's bootstrap calls it with the host. A test with a fake host calls it directly (see `office-frame-kit`'s README for the host's members):

```ts
import start from "@kaigilb/gilbplatformcode-excel-frame";

await start(host); // draws the sheet into host.root, then sends { type: "shown", state: { sheet, sheets, sheetName, scale } }
```

## What the host must supply

- The `OfficeHost` that the sealed frame's bootstrap makes: `file`, `name`, `root`, `send`, `assets` (with `xlsx_parser_bg.wasm`), `theme`, `onTheme`, `onCmd`, `need`. If the wasm is missing from `assets` the viewer sends `{ type: "error", code: "failed" }`.
- The frame's CSS variables, read by name, each with a fallback: `--paper`, `--paper-2`, `--surface`, `--surface-sunken`, `--ink`, `--ink-soft`, `--line`, `--sel`, `--accent`, `--r-md`, `--fv-font`.
- Nothing else: no vault, no network, no origin setting, no sign-in. The unit has no host members of its own.

## Do not

- Do not move the shim import below the library's. The first import of `excel.ts` must stay `@kaigilb/gilbplatformcode-office-frame-kit/shim`; a test pins it, because the shim must patch `Blob` and `Worker` before silurus loads.
- Do not give silurus a font option, a fetch or a Worker of its own, and do not put a host name in `BAD_SHEET`. A test pins each.
- Do not open this file outside a sealed frame.

## Wrong readings

- "It is tested in a real browser here." It is not. The source app proves the frame in real browsers (`scripts/meter/fileview-office-proof.mjs`); that script is not ported. Here the tests run the viewer against a small fake of silurus and read the source.
- "Font fallback is a bug." A document's font that is not on the machine falls back to an installed font; that is silurus's behaviour and the unit's choice (no web font).
- "`excel-frame` shares the kit's frame like Word and PowerPoint." It does not: it has its own `prepare` that repeats `scrollFrame.ts`'s (style, wasm address, `window.open` turned into a `link` message, mount) and adds the line. Kept.
- "The 256 MiB rewrite limit is one number." `MAX_REWRITE_BYTES` is declared in `office-frame-kit`'s `prepass.ts` and again in `xlsxSheets.ts`. Kept.
- "The sheet arrows are silurus's." silurus's own arrows beside its tab strip are hidden (`.xlsx-tab-nav`); the app's Previous and Next sheet commands stay, and so does the tab strip.
- "An emptied sheet is a lost sheet." The tab stays and the note says why; the other sheets open as usual.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/fileview-frames/excel.ts` lines 1-449 to `src/excel.ts`.
- `src/fileview-frames/office/xlsxSheets.ts` lines 1-190 to `src/xlsxSheets.ts`.
- Tests ported to `src/`: `excel.test.ts` (16 tests run: 12 written, one table of 5 cases), `excel.arrows.test.ts` (1), `xlsxSheets.test.ts` (10).
- The viewer tests run under jsdom 29.1.1 (a devDependency, the app's locked version), as the app's did; the app set it for every test file.
- No fixtures: every test builds its workbook in memory (made-up sheet names and cells).

Named changes, and only these (exact before and after):

1. **Import paths** (lines 9, 11, 12, 13 and 14; the order is the app's, the shim stays first):
   - `import { resolver } from "./office/shim";` is `... from "@kaigilb/gilbplatformcode-office-frame-kit/shim";` (line 9)
   - `from "./office/prepass"` is `from "@kaigilb/gilbplatformcode-office-frame-kit/prepass"` (line 11)
   - `from "./office/xlsxSheets"` is `from "./xlsxSheets"` (line 12; the file moved into this unit)
   - `from "./office/host"` is `from "@kaigilb/gilbplatformcode-office-frame-kit/host"` (line 13)
   - `from "./office/scrollFrame"` is `from "@kaigilb/gilbplatformcode-office-frame-kit/scrollFrame"` (line 14)
2. **The app's name** (line 19, a host literal): `export const BAD_SHEET = "GilbApp can't show this sheet.";` is `export const BAD_SHEET = "The app can't show this sheet.";`. The same change was made in `sealed-frame`'s `frameLoader.ts` ("GilbApp has been updated" is "The app has been updated").
3. **Comments only** (lines 3 and 8): `./office/resolver.ts` reads `office-frame-kit's resolver.ts`, and `./office/xlsxSheets.ts` reads `./xlsxSheets.ts`. In `excel.arrows.test.ts` the round tag "B7 C5:" at the start of line 1 is removed. `xlsxSheets.ts` has no change.
4. **Tests** (`excel.test.ts`, the same inputs and expectations, each change named):
   - `vi.mock("./office/shim", ...)` is `vi.mock("@kaigilb/gilbplatformcode-office-frame-kit/shim", ...)`, and `import type { OfficeHost } from "./office/host"` is the kit's `/host`.
   - The expected string of the shim import is `"@kaigilb/gilbplatformcode-office-frame-kit/shim"` where it was `"./office/shim"`.
   - `xlsxSheets.test.ts` and `excel.arrows.test.ts` change nothing but the tag in the comment above.

With comments stripped, `excel.ts` is token for token the app's except the five import lines and the `BAD_SHEET` string; `xlsxSheets.ts` is the app's.

New files: `src/index.ts` (the default export, `SHEET_LIMITS`, `TOO_BIG_SHEET`, `BAD_SHEET` and everything `xlsxSheets.ts` exports), `src/rawImport.d.ts` (the `*?raw` declaration `excel.arrows.test.ts` needs to typecheck), `src/frame.test.ts` (5 tests: the default export is a function named `start` that takes the host, the package entry hands out the same one, `BAD_SHEET` is "The app can't show this sheet." and has no host name, at the module and at the entry, and no source file of the unit names a host), `src/hostAgnostic.test.ts` (10), `scripts/check-host-agnostic.mjs` (it allows imports of `./x`, `@silurus/ooxml/xlsx`, `fflate` and the kit's `shim`, `prepass`, `host` and `scrollFrame`), `.npmrc`.

## Licences

`@silurus/ooxml` is MIT. `fflate` is MIT (used here by `xlsxSheets.ts` and by the kit's pre-pass).
