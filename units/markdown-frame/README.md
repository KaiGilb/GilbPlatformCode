Needs: sealed-frame, text-view

# markdown-frame

## What this is

Shows a Markdown file inside a sealed frame: parsed in a worker (GitHub-flavoured), built into the page by an allow-list (no HTML from the file, no script), front matter as a table, find, safe links; 2 MiB cap.

The 2 MiB cap is the file viewer's door, not this unit's code: the app only hands a Markdown file to this viewer when it is at most 2 MiB (`MARKDOWN_FRAME_MAX_BYTES` in the source app's `fileViewWords.ts`, which is a later unit). What this unit holds is a node limit (`MAX_NODES` 400 000, over it the file is "too-big") and a depth limit (`MAX_DEPTH` 60, deeper is drawn as plain text).

It runs inside the sealed frame of `sealed-frame` (where it can reach nothing). Six source files, 748 lines:

- `src/markdown.ts` (139): `start(host)`. Decodes the bytes (`decodeText` from `text-view`), makes the parser's Worker from a blob (its code arrives in `host.assets.worker`, stopped after 20 s), builds the page in slices of at most 30 ms with a yield between, wires links and find.
- `src/markdown.worker.ts` (22): the Worker. Parses with `mdParse` and answers with the tree, or `too-big`, or `failed`.
- `src/mdParse.ts` (55): `unified` with `remark-parse`, `remark-gfm` and `remark-rehype`; raw HTML in the file is kept as text.
- `src/mdCore.ts` (168): front matter, the tree changes, the limits. No DOM, no parser.
- `src/mdDom.ts` (237): the allow-list builder. Elements are made with `createElement` and `textContent`, never `innerHTML`. A tag not on the allow-list is dropped and its children stay; only allow-listed class names and a few properties are copied; a link is an `a role=link` with its address in a data attribute, and only `http:`, `https:` and `mailto:` addresses count (any other is plain text); a picture is never fetched, it is a quiet placeholder with its alt text; front matter is label and value rows.
- `src/mdFind.ts` (127): find inside the page (marks, next, previous, close; at most 2 000 matches).

The file's default export is `start(host)`, which is the contract of `fileview-frames-plugin`: the plugin builds each entry file into one script and the frame calls `start` with the host.

## What this is not

- Not the file viewer. It has no toolbar, no download, no file fetch, no size check; the app's toolbar sends it commands (`find`, `findNext`, `findPrev`, `findClose`) and reads its messages.
- Not a Markdown editor, and not an HTML renderer: nothing in a file runs, and HTML in a file is shown as text.
- Not a converter: `mdRender.ts` of the source (parse then build in one call, used only by the app's tests) is not shipped; a copy is in `test/` for the tests.
- Not tested in a real browser here. The source app proves the frame in real browsers; that script is not ported.

## How to take it

Package: `@kaigilb/gilbplatformcode-markdown-frame`. It needs `sealed-frame` (0.1.1 or later, for its `/frameProtocol` subpath), `text-view` (for `decodeText`), and `unified`, `remark-parse`, `remark-gfm` and `remark-rehype`. `node scripts/peers.mjs units/markdown-frame` prints the install line:

```sh
npm install --install-links react@^19.0.0 remark-gfm@^4.0.1 remark-parse@^11.0.0 remark-rehype@^11.1.2 unified@^11.0.5 <path-to-the-library>/units/sealed-frame <path-to-the-library>/units/text-view <path-to-the-library>/units/markdown-frame
```

(`react` is there because `text-view` and `sealed-frame` ask for it in the app; the viewer's own bundle has none. The line your `peers.mjs` prints is the one to use.) Put `install-links=true` in your app's `.npmrc` so the units are installed as copies. The package ships TypeScript source; the build plugin compiles it.

To show it, give `units/fileview-frames-plugin` the entry file as the viewer named `markdown`, and its worker as the worker of `markdown`:

```ts
import path from "node:path";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";

const pkg = (file: string) => path.resolve("node_modules/@kaigilb/gilbplatformcode-markdown-frame/src", file);

export default defineConfig({
  plugins: [
    fileviewFrames({
      entries: { markdown: pkg("markdown.ts") },
      workers: { markdown: pkg("markdown.worker.ts") },
    }),
  ],
});
```

```tsx
<SealedFrame viewer="markdown" bytes={file} name="notes.md" onFail={onFail} />
```

(`SealedFrame` is `units/sealed-frame`'s component; its README has the props.) Keep `entries` and `workers` together: when `workers` is absent the plugin looks for `markdown.worker.ts` in its `framesDir`, not in the package.

The plugin builds the entry with a nested Vite build and, for you, swaps the DOM build of `decode-named-character-reference` (which `micromark` pulls in, and which sets `innerHTML`) for its plain entity table. That swap is the plugin's own; a build of this unit with another bundler must do the same, or the frame's bundle carries an `innerHTML` use. Nothing needs configuring when the plugin builds it.

The built bundle has no React: it takes `MAX_LINK_CHARS` from `sealed-frame`'s `/frameProtocol` subpath, which imports nothing. A test builds the viewer and its worker through the plugin and checks for React and for the virtual module. Measured: `markdown.ts` is 12 639 bytes built, 0 React hits.

The end-to-end viewer, `file-viewer`, which picks the right viewer for a file and draws the toolbar, comes in a later batch of this share. This unit alone is the Markdown frame.

## Examples

`start` is not called by your code: the frame's bootstrap calls it with the host. A test with a fake host calls it directly:

```ts
import start from "@kaigilb/gilbplatformcode-markdown-frame";

await start(host); // draws the page into host.root, sends { type: "shown" } when the first slice is on screen
```

## What the host must supply

- The `MarkdownHost` the sealed frame's bootstrap makes (`export type MarkdownHost` in `src/markdown.ts`): `file` (the bytes), `name`, `root` (the element to draw in), `send(message)`, `assets` (with `worker`: the parser Worker's code), and `onCmd(handler)` (the commands `find`, `findNext`, `findPrev`, `findClose`).
- What it sends: `{ type: "shown" }`, `{ type: "state", state }` (find state), `{ type: "link", url }` when an outside link is activated, `{ type: "wantFind" }`, and `{ type: "error", code }` with `unreadable` (not text), `failed` (no worker, a parse error, or 20 s passed) or `too-big` (over the node limit).
- The frame's CSS variables, read by name: `--paper`, `--ink`, `--ink-soft`, `--ink-faint`, `--line`, `--line-2`, `--accent`, `--accent-soft`, `--accent-ink`, `--surface-sunken`, `--r-sm`, `--r-md`.
- The size check (2 MiB) before the file is handed over.
- Nothing else: no vault, no network, no origin setting, no sign-in. The unit has no host members of its own.

## Do not

- Do not import protocol constants from `sealed-frame`'s entry: it imports React and `virtual:fileview-frames`, and a viewer's bundle must have neither. Use `/frameProtocol`. A test builds the bundle and fails on React.
- Do not add `innerHTML`, `insertAdjacentHTML` or a raw HTML parser to the builder: the allow-list is the safety.
- Do not copy an attribute from a file's tree other than the allow-listed ones. A test gives the builder a hostile tree (event attributes, a script tag, a `javascript:` address, a style) and checks none reaches the page.
- Do not open this file outside a sealed frame.

## Wrong readings

Kept as the source has them (the extraction fixes nothing); each is for the source app's owner.

- "The unit enforces the 2 MiB cap." It does not: the cap is the door's, outside this unit. The unit's own limits are the node count and the depth.
- "It is tested in a real browser here." It is not: the source's proof is a real-browser script that is not ported. Here the tests run the builder in jsdom and read the source.
- "`mdRender` is part of the unit." It is a test helper kept in `test/`, outside the package's `files`.
- The "too-big" error is for a tree over `MAX_NODES`, not for a big file.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/fileview-frames/markdown.ts` lines 1-139 to `src/markdown.ts`; `markdown.worker.ts` 1-22 to `src/markdown.worker.ts`.
- `src/lib/fileview/mdCore.ts` 1-168, `mdDom.ts` 1-237, `mdFind.ts` 1-127, `mdParse.ts` 1-55 to `src/` under the same names.
- `src/lib/fileview/mdRender.ts` 1-20 to `test/mdRender.ts` (tests only).
- Tests ported to `src/`: `markdown.test.ts` (15), `mdDom.test.ts` (2), `mdFind.test.ts` (11). No fixtures.
- Not copied: `decodeText` (it is `text-view`'s `/decodeText`).

Named changes, and only these (exact before and after):

1. **Import paths** (the order is the app's):
   - `markdown.ts` line 7: `"../lib/fileview/decodeText"` is `"@kaigilb/gilbplatformcode-text-view/decodeText"`.
   - `markdown.ts` lines 8, 9, 10: `"../lib/fileview/mdDom"`, `"../lib/fileview/mdFind"`, `"../lib/fileview/mdCore"` are `"./mdDom"`, `"./mdFind"`, `"./mdCore"`.
   - `markdown.worker.ts` line 3: `"../lib/fileview/mdParse"` is `"./mdParse"`.
   - `mdDom.ts` line 3: `"./frameProtocol"` is `"@kaigilb/gilbplatformcode-sealed-frame/frameProtocol"`.
2. **Tests** (the same inputs and expectations, each change named):
   - `markdown.test.ts`: `mdRender` is read from `"../test/mdRender"` and `mdCore` from `"./mdCore"`.
   - `mdFind.test.ts`: `mdRender` is read from `"../test/mdRender"`; the first comment loses the round tag `B7 C3: `.
   - `mdDom.test.ts`: unchanged.
   - `test/mdRender.ts`: a copy of the app's `mdRender.ts` whose two imports read `"../src/mdParse"` and `"../src/mdDom"`.

With comments stripped, the six source files are token for token the app's except the six import lines. No app name is in the source.

New files: `src/index.ts` (`export { default } from "./markdown"`), `src/frame.test.ts` (2: the default export is a function named `start` taking the host; the package entry hands out the same one), `src/safety.test.ts` (7: a hostile tree gives no script, no `on*` attribute, no style or src attribute, no `javascript:` value, links only as data attributes, only allow-listed classes; the two limits), `src/bundle.test.ts` (2: the viewer and its worker built through the plugin have no React and no virtual module), `src/hostAgnostic.test.ts` (10), `scripts/check-host-agnostic.mjs` (it allows imports of `./x`, the four parser packages, `sealed-frame/frameProtocol` and `text-view/decodeText`), `.npmrc`.

The ported `markdown.test.ts` already pins that raw HTML (`<script>`, `onerror`, `onclick`) is shown as text and that a `javascript:` link is dropped; `safety.test.ts` adds the builder's own check on a tree no file could make.

## Licences

`unified`, `remark-parse`, `remark-gfm` and `remark-rehype` are MIT. Their 75 packages in all (read from the installed copies) are MIT, except `@ungap/structured-clone`, which is ISC.
