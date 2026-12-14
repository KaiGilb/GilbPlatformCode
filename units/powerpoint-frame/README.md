Needs: office-frame-kit

# powerpoint-frame

## What this is

Shows a PowerPoint (.pptx) file inside a sealed frame: slides drawn on canvas, media playback off, no network.

It is one file, `src/powerpoint.ts`, of 50 lines. It runs inside the sealed frame of `sealed-frame` (where it can reach nothing) and shows the document with silurus's `PptxScrollViewer` from `@silurus/ooxml` 0.91.2: all slides under each other, drawn on canvas, with a text layer for selecting and finding. Hidden slides are skipped (`hiddenSlideMode: "skip"`). Nothing in a deck runs or plays: no macro, no animation, no video or audio (`enableMediaPlayback: false`), and a picture that is a link to an address is not fetched. Text is drawn in the machine's own fonts; no web font is ever asked for. A TIFF picture is shown as silurus's "TIFF image unavailable" box: its opt-in TIFF part (`@silurus/ooxml/tiff`) was tried and left off, because with it a slide that has a TIFF is not drawn at all. An outside link never navigates the frame: it becomes a `link` message for the app. A link to another slide jumps within the deck. The shared work (the pre-pass, the resolver, the zoom, find and scroll commands, the state messages) is `office-frame-kit`; this file names only what is Word's own: the library class and its options, the wasm name `pptx_parser_bg.wasm`, and the word `slide`.

The file's default export is `start(host)`, which is the contract of `fileview-frames-plugin`: the plugin builds each entry file into one script and the frame calls `start` with the host.

## What this is not

- Not the file viewer. It has no toolbar, no download, no file fetch; the app's toolbar sends it commands (zoom, fit, find, slide) and reads its `state` messages.
- Not a parser. The parsing is `@silurus/ooxml`'s wasm, which the build lists as `pptx_parser_bg.wasm` and the frame hands in with `start`.
- Not a presenter and not an editor: no slide show, no notes view, no animation, no sound or video.
- Not for legacy `.ppt` files. Any library error code the kit does not know, `legacy-binary-format` among them, is shown as an unreadable file.

## How to take it

Package: `@kaigilb/gilbplatformcode-powerpoint-frame`. It needs `office-frame-kit` and `@silurus/ooxml`. `node scripts/peers.mjs units/powerpoint-frame` prints the install line:

```sh
npm install --install-links @silurus/ooxml@^0.91.2 fflate@^0.8.4 <path-to-the-library>/units/office-frame-kit <path-to-the-library>/units/powerpoint-frame
```

Put `install-links=true` in your app's `.npmrc` so the units are installed as copies. The package ships TypeScript source; the build plugin compiles it.

To show it, give `units/fileview-frames-plugin` the entry file as the viewer named `powerpoint` (that name is the one the plugin lists the wasm file under), and show it with `units/sealed-frame`:

```ts
import path from "node:path";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const powerpoint = path.resolve("node_modules/@kaigilb/gilbplatformcode-powerpoint-frame/src/powerpoint.ts");

export default defineConfig({
  plugins: [fileviewFrames({ entries: { powerpoint } })],
});
```

```tsx
<SealedFrame viewer="powerpoint" bytes={file} name="deck.pptx" onFail={onFail} />
```

(`SealedFrame` is `units/sealed-frame`'s component; its README has the props.) The plugin also needs `@silurus/ooxml` at the app's root, because it copies `node_modules/@silurus/ooxml/dist/pptx_parser_bg.wasm` into the build and sends it to the frame by its sha256.

The end-to-end viewer, `file-viewer`, which picks the right viewer for a file and draws the toolbar, comes in a later batch of this share. This unit alone is the PowerPoint frame.

## Examples

`start` is not called by your code: the frame's bootstrap calls it with the host. A test with a fake host calls it directly (see `office-frame-kit`'s README for the host's members):

```ts
import start from "@kaigilb/gilbplatformcode-powerpoint-frame";

await start(host); // draws the slides into host.root, then sends { type: "shown", state: { slide, slides, scale } }
```

## What the host must supply

- The `OfficeHost` that the sealed frame's bootstrap makes: `file`, `name`, `root`, `send`, `assets` (with `pptx_parser_bg.wasm`), `theme`, `onTheme`, `onCmd`, `need`. If the wasm is missing from `assets` the viewer sends `{ type: "error", code: "failed" }`.
- The frame's CSS variables, read by name: `--paper-2` (the page background behind the sheets; `#e8e8e8` when unset).
- Nothing else: no vault, no network, no origin setting, no sign-in. The unit has no host members of its own.

## Do not

- Do not move the shim import below the library's. The first import of `powerpoint.ts` must stay `@kaigilb/gilbplatformcode-office-frame-kit/shim`; a test pins it, because the shim must patch `Blob` and `Worker` before silurus loads.
- Do not give silurus a font option, a fetch or a Worker of its own, and do not turn media playback on. A test pins each: no font option, no address, no `ooxml/tiff`, and `enableMediaPlayback: false`.
- Do not open this file outside a sealed frame.

## Wrong readings

- "It is tested in a real browser here." It is not. The source app proves the frame in real browsers (`scripts/meter/fileview-office-proof.mjs`); that script is not ported. Here the tests run the viewer against a small fake of silurus and read the source.
- "Font fallback is a bug." A document's font that is not on the machine falls back to an installed font; that is silurus's behaviour and the unit's choice (no web font).
- "A TIFF in a deck is drawn." It is the box "TIFF image unavailable", by choice (see What this is).
- "`slideCount` is what the toolbar shows." The state counts the visible slides (`visibleSlideCount`) while the scroll command clamps to `slideCount`, which includes hidden ones.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/fileview-frames/powerpoint.ts` lines 1-50 to `src/powerpoint.ts`.
- Test ported to `src/`: `powerpoint.test.ts` (12 tests run: 7 written, one table of 5 cases).
- The viewer tests run under jsdom 29.1.1 (a devDependency, the app's locked version), as the app's did; the app set it for every test file.
- No fixtures: the test builds its fake silurus and reads source files.

Named changes, and only these (exact before and after):

1. **Import paths** (lines 8, 10 and 11; the order is the app's, the shim stays first):
   - `import "./office/shim";` is `import "@kaigilb/gilbplatformcode-office-frame-kit/shim";`
   - `from "./office/scrollFrame"` is `from "@kaigilb/gilbplatformcode-office-frame-kit/scrollFrame"`
   - `from "./office/host"` is `from "@kaigilb/gilbplatformcode-office-frame-kit/host"`
2. **Comments only** (lines 3, 5 and 7): `./office/resolver.ts` and `./office/scrollFrame.ts` read `office-frame-kit's resolver.ts` and `office-frame-kit's scrollFrame.ts`; line 5 also loses "(see the B5 hand-back)", an internal round tag.
3. **Tests** (`powerpoint.test.ts`, the same inputs and expectations, each change named):
   - `vi.mock("./office/shim", ...)` is `vi.mock("@kaigilb/gilbplatformcode-office-frame-kit/shim", ...)`, and `import type { OfficeHost } from "./office/host"` is the kit's `/host`.
   - The test that reads `office/scrollFrame.ts` (line 170) reads it from the installed kit (`createRequire(...).resolve("@kaigilb/gilbplatformcode-office-frame-kit/package.json")`, then its `src/scrollFrame.ts`).
   - The expected string of the shim import is `"@kaigilb/gilbplatformcode-office-frame-kit/shim"` where it was `"./office/shim"`.

With comments stripped, `powerpoint.ts` is token for token the app's except the three import lines.

New files: `src/index.ts` (`export { default } from "./powerpoint"`), `src/frame.test.ts` (2 tests: the default export is a function named `start` that takes the host, and the package entry hands out the same one), `src/hostAgnostic.test.ts` (10), `scripts/check-host-agnostic.mjs` (it allows imports of `./x`, `@silurus/ooxml/pptx` and the kit's `shim`, `scrollFrame` and `host`), `.npmrc`.

## Licences

`@silurus/ooxml` is MIT. `fflate` (used by the kit's pre-pass) is MIT.
