# text-view

Shows a plain-text file in the page fast, even when large: cut into pieces as you scroll, wrap on or off, find hits marked and scrolled to; with `decodeText` to turn file bytes into text (BOM, UTF-8, windows-1252).

## What this is

Shows a plain-text file in the page fast, even when large: cut into pieces as you scroll, wrap on or off, find hits marked and scrolled to; with `decodeText` to turn file bytes into text (BOM, UTF-8, windows-1252).

- `TextView` (default export too): props `text` (a string), `wrap` (true wraps long lines, false keeps each on one line) and the optional `marks` (a `TextMarks`, default `null`). It draws the text as text content (never HTML) inside one `<pre>`, so the browser's own find and selection work. Over `PIECED_OVER_CHARS` (2 MB of characters) it draws the first piece only: a piece ends after `PIECE_LINES` (2,000) lines or `PIECE_CHARS` (256 K characters), whichever comes first, and one line longer than that is cut into slices. The next piece is added when the person scrolls within 400 px of the end, and a "Show all" button draws the rest. The match the person is at is scrolled to the centre, and the pieces needed to reach it are drawn.
- `TextMarks`: the type `{ starts: number[]; length: number; at: number }`. `starts` are character offsets into `text` of each hit, `length` is the hit's length, `at` is the index in `starts` of the hit the person is at (it gets `data-current="true"`). Each hit is drawn in a `<mark>`; the text inside is still text content.
- `PIECED_OVER_CHARS`, `PIECE_LINES`, `PIECE_CHARS`: the limits above.
- `decodeText(bytes)`: file bytes to `{ text, encoding }`, or `null` when the bytes are not text. A byte-order mark decides first (UTF-8, UTF-16 little or big endian), then a NUL in the first 8,192 bytes means binary (`null`), then strict UTF-8, then windows-1252. It does not need React: take it alone from the subpath `@kaigilb/gilbplatformcode-text-view/decodeText`.

## What this is not

- Not the file viewer's find box, paging or full-window controls. The units that find text in a file and move through it come later and import `TextMarks` from here.
- Not a code editor or a syntax highlighter. It draws plain text, nothing is coloured.
- Not a Markdown, PDF, Word or picture view. Those run in the sealed frame (`sealed-frame`) or are other units.
- Not a virtual list. Pieces already drawn stay drawn; only the first one is drawn at start.
- Not the finder. It draws the hits it is given and does not search.

## How to take it

Package: `@kaigilb/gilbplatformcode-text-view`

From a clone of this repository, install the unit's folder:

```sh
npm install --install-links react@^19.0.0 <path-to-the-library>/units/text-view
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

The package ships TypeScript source (`src/`); your bundler compiles it. React 19 is a peer. Two exports: the entry (`.`) and `./decodeText`, which holds one function and imports nothing.

### Styling

Tailwind utility classes over CSS variables, no stylesheet of its own. With Tailwind v4, add the unit's source to the scan: `@source "<path>/units/text-view/src";`. The page must define `--ink` (the text), `--accent` and `--accent-ink` (the hit the person is at), `--accent-soft` (the other hits), `--line`, `--surface` and `--r-md` (the Show all button). Without them the text and the hits still draw, unstyled. The component fills its parent (`h-full overflow-auto`): give the parent a height. The test id `file-view-text` is on the scrolling box.

## Examples

```tsx
import { useMemo, useState } from "react";
import TextView, { decodeText, type TextMarks } from "@kaigilb/gilbplatformcode-text-view";

function LogView({ bytes }: { bytes: ArrayBuffer }) {
  const [wrap, setWrap] = useState(true);
  const decoded = useMemo(() => decodeText(bytes), [bytes]);
  if (!decoded) return <p>This file is not text.</p>;
  const marks: TextMarks = { starts: [0], length: 5, at: 0 };
  return (
    <div style={{ height: 480 }}>
      <button onClick={() => setWrap(!wrap)}>Wrap</button>
      <TextView text={decoded.text} wrap={wrap} marks={marks} />
    </div>
  );
}
```

Without React:

```ts
import { decodeText } from "@kaigilb/gilbplatformcode-text-view/decodeText";

const result = decodeText(await file.arrayBuffer()); // { text, encoding } or null
```

## What the host must supply

Nothing to call: the unit has no host members and reaches no network or app. It needs the CSS variables above and a parent with a height. Keep `marks` the same object until the hits or the current one change: the scroll to the current hit runs whenever `marks` is a new object.

## Do not

- Do not put HTML in `text` expecting it to render: it is drawn as text.
- Do not build a new `marks` object on every render; the view scrolls to the current hit each time it changes.
- Do not give `marks` offsets that overlap or lie past the end of the drawn text: such a hit is skipped (see Wrong readings).
- Do not use `decodeText` to guess a file's type; it answers only "text, and in which encoding" or "not text".

## Wrong readings

These are kept as the source app has them (extraction does not fix them); each is on the list for the owner.

- "Every hit is marked." A hit that starts before the end of the previous one, or ends past the drawn text (in a huge text, not yet drawn), is skipped silently. In a huge text the pieces up to the hit the person is at are drawn, so that one is always there; the others past the drawn pieces appear as the person scrolls.
- "`decodeText` is strict about everything." Only the UTF-8 try is strict. Anything that fails it is read as windows-1252, which accepts every byte, so a binary file whose first 8 KB has no NUL (a long text header on a binary) comes out as garbage text, not `null`. A NUL after the first 8,192 bytes is not seen.
- "UTF-16 without a BOM is read." It is refused (`null`): it has NULs.
- "The 2 MB limit is bytes." It is characters (`text.length`).
- "A piece is always 2,000 lines." It is 2,000 lines or 256 K characters, whichever comes first, and the last piece is shorter. When not all pieces are shown, one trailing newline is dropped from the drawn text.
- "`wrap` changes the pieces." It does not; it only changes the `<pre>`'s white-space.
- The first doc comment above `usePieces` in the source describes `TextView`; it was left where it is.

## Where it came from

The GilbApp file viewer, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/components/fileview/TextView.tsx` (lines 1 to 126) to `src/TextView.tsx`.
- `src/lib/fileview/decodeText.ts` (1 to 21) to `src/decodeText.ts`.
- `src/components/fileview/useFinder.ts` (line 8, the `TextMarks` type) to the new file `src/textMarks.ts`.
- Tests: `src/components/fileview/TextView.test.tsx` (3) and `src/lib/fileview/decodeText.test.ts` (6) to `src/`, copied whole.

Copied by script. A diff with comments stripped shows only the named change.

Named change, and only this:

- **TextMarks moves here.** `TextView.tsx` line 2: `import type { TextMarks } from "./useFinder";` becomes `import type { TextMarks } from "./textMarks";`. The type moves to the unit that owns it; the engine will import it from this unit. The entry exports `TextMarks`.

Also found as / not the same as:

- `decodeText` is also used by the Markdown frame and by the file viewer's engine; they will take it from this unit's `./decodeText` subpath.
- `text-find-words` (library) is a different thing: it holds the words for a text-find message, not the view.
- The sealed frame's own viewers (Markdown and others) do not use `TextView`; plain text is drawn here, in the page, not in the frame.

## Tests

16 tests in 3 files (`npx vitest run`).

Ported unchanged from the app (9): `TextView.test.tsx` 3 ("draws a small text whole, with no Show all", "draws a text over 2 MB in pieces of 2,000 lines until Show all", "draws one huge line in slices too, and the slices put together are the whole line") and `decodeText.test.ts` 6 ("reads UTF-8", "drops a UTF-8 BOM", "reads UTF-16 little and big endian by BOM", "falls back to windows-1252 when the bytes are not UTF-8", "refuses binary: a NUL in the first 8 KB without a UTF-16 BOM", "accepts an empty file as empty text").

Added (7, `exports.test.ts`): "are exactly this list (TextMarks is a type, so it is not a value)"; "the default export is the TextView component"; "TextMarks is exported from the entry: a value of that type draws its hits in <mark>" (a type test: `npm run typecheck` fails if the entry does not export it); "TextMarks has the shape starts, length, at (the source line, kept word for word)"; "is mapped in package.json to a file of its own"; "that file imports nothing, so React is not pulled in"; "decodeText from the subpath file is the same function the entry exports".

Mutation checks are logged outside the unit; the dispatcher's own are the ones that count.
