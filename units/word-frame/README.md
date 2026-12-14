Needs: office-frame-kit

# word-frame

## What this is

Shows a Word (.docx) file inside a sealed frame: pages drawn on canvas with selectable, findable text, no web fonts, no network.

It is one file, `src/word.ts`, of 48 lines. It runs inside the sealed frame of `sealed-frame` (where it can reach nothing) and shows the document with silurus's `DocxScrollViewer` from `@silurus/ooxml` 0.91.2: pages drawn on canvas, with a text layer for selecting and finding. Text is drawn in the machine's own fonts; no web font is ever asked for. An outside link never navigates the frame: it becomes a `link` message for the app. A link inside the document jumps within it. The shared work (the pre-pass, the resolver, the zoom, find and scroll commands, the state messages) is `office-frame-kit`; this file names only what is Word's own: the library class and its options, the wasm name `docx_parser_bg.wasm`, and the word `page`.

The file's default export is `start(host)`, which is the contract of `fileview-frames-plugin`: the plugin builds each entry file into one script and the frame calls `start` with the host.

## What this is not

- Not the file viewer. It has no toolbar, no download, no file fetch; the app's toolbar sends it commands (zoom, fit, find, page) and reads its `state` messages.
- Not a parser. The parsing is `@silurus/ooxml`'s wasm, which the build lists as `docx_parser_bg.wasm` and the frame hands in with `start`.
- Not an editor, and not a macro runner: nothing in a document runs.
- Not for legacy `.doc` files. Any library error code the kit does not know, `legacy-binary-format` among them, is shown as an unreadable file.

## How to take it

Package: `@kaigilb/gilbplatformcode-word-frame`. It needs `office-frame-kit` and `@silurus/ooxml`. `node scripts/peers.mjs units/word-frame` prints the install line:

```sh
npm install --install-links @silurus/ooxml@^0.91.2 fflate@^0.8.4 <path-to-the-library>/units/office-frame-kit <path-to-the-library>/units/word-frame
```

Put `install-links=true` in your app's `.npmrc` so the units are installed as copies. The package ships TypeScript source; the build plugin compiles it.

To show it, give `units/fileview-frames-plugin` the entry file as the viewer named `word` (that name is the one the plugin lists the wasm file under), and show it with `units/sealed-frame`:

```ts
import path from "node:path";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const word = path.resolve("node_modules/@kaigilb/gilbplatformcode-word-frame/src/word.ts");

export default defineConfig({
  plugins: [fileviewFrames({ entries: { word } })],
});
```

```tsx
<SealedFrame viewer="word" bytes={file} name="report.docx" onFail={onFail} />
```

(`SealedFrame` is `units/sealed-frame`'s component; its README has the props.) The plugin also needs `@silurus/ooxml` at the app's root, because it copies `node_modules/@silurus/ooxml/dist/docx_parser_bg.wasm` into the build and sends it to the frame by its sha256.

The end-to-end viewer, `file-viewer`, which picks the right viewer for a file and draws the toolbar, comes in a later batch of this share. This unit alone is the Word frame.

## Examples

`start` is not called by your code: the frame's bootstrap calls it with the host. A test with a fake host calls it directly (see `office-frame-kit`'s README for the host's members):

```ts
import start from "@kaigilb/gilbplatformcode-word-frame";

await start(host); // draws the pages into host.root, then sends { type: "shown", state: { page, pages, scale } }
```

## What the host must supply

- The `OfficeHost` that the sealed frame's bootstrap makes: `file`, `name`, `root`, `send`, `assets` (with `docx_parser_bg.wasm`), `theme`, `onTheme`, `onCmd`, `need`. If the wasm is missing from `assets` the viewer sends `{ type: "error", code: "failed" }`.
- The frame's CSS variables, read by name: `--paper-2` (the page background behind the sheets; `#e8e8e8` when unset).
- Nothing else: no vault, no network, no origin setting, no sign-in. The unit has no host members of its own.

## Do not

- Do not move the shim import below the library's. The first import of `word.ts` must stay `@kaigilb/gilbplatformcode-office-frame-kit/shim`; a test pins it, because the shim must patch `Blob` and `Worker` before silurus loads.
- Do not give silurus a font option, a fetch or a Worker of its own. A test pins that there is none, and the resolver would refuse the address.
- Do not open this file outside a sealed frame.

## Wrong readings

- "It is tested in a real browser here." It is not. The source app proves the frame in real browsers (`scripts/meter/fileview-word-proof.mjs`); that script is not ported. Here the tests read the source and, for the frame work, use the kit's own tests.
- "Font fallback is a bug." A document's font that is not on the machine falls back to an installed font; that is silurus's behaviour and the unit's choice (no web font).
- "The page count is final when the file opens." It grows while the file is laid out (`progressiveLayout: true`).

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/fileview-frames/word.ts` lines 1-48 to `src/word.ts`.
- Test ported to `src/`: `word.test.ts` (6).
- No fixtures: the test reads source files only.

Named changes, and only these (exact before and after):

1. **Import paths** (lines 7, 9 and 10; the order is the app's, the shim stays first):
   - `import "./office/shim";` is `import "@kaigilb/gilbplatformcode-office-frame-kit/shim";`
   - `from "./office/scrollFrame"` is `from "@kaigilb/gilbplatformcode-office-frame-kit/scrollFrame"`
   - `from "./office/host"` is `from "@kaigilb/gilbplatformcode-office-frame-kit/host"`
2. **Comments only** (lines 3 and 6): `./office/resolver.ts` and `./office/scrollFrame.ts` read `office-frame-kit's resolver.ts` and `office-frame-kit's scrollFrame.ts`.
3. **Tests** (`word.test.ts`, the same inputs and expectations, each change named):
   - The test reads the kit's sources from the installed kit (`createRequire(...).resolve("@kaigilb/gilbplatformcode-office-frame-kit/package.json")`, then its `src/`) instead of `./office/`.
   - The expected string of the shim import is `"@kaigilb/gilbplatformcode-office-frame-kit/shim"` where it was `"./office/shim"`.
   - The list of the shared files the test expects is `host.ts, index.ts, prepass.ts, resolver.ts, scrollFrame.ts, shim.ts` where it was `host.ts, prepass.ts, resolver.ts, scrollFrame.ts, shim.ts, xlsxSheets.ts`: `xlsxSheets.ts` is in `excel-frame` and `index.ts` is the kit's new entry file.

With comments stripped, `word.ts` is token for token the app's except the three import lines.

New files: `src/index.ts` (`export { default } from "./word"`), `src/frame.test.ts` (2 tests: the default export is a function named `start` that takes the host, and the package entry hands out the same one), `src/hostAgnostic.test.ts` (10), `scripts/check-host-agnostic.mjs` (it allows imports of `./x`, `@silurus/ooxml/docx` and the kit's `shim`, `scrollFrame` and `host`), `.npmrc`.

## Licences

`@silurus/ooxml` is MIT. `fflate` (used by the kit's pre-pass) is MIT.
