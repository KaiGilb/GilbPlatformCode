# svg-xml-kit

The small SVG and XML helpers the SVG bound and the SVG viewer share: draw-size fitting, data: URL scanning and decoding, and an XML entity-expansion check.

## What this is

The small SVG and XML helpers the SVG bound and the SVG viewer share: draw-size fitting, data: URL scanning and decoding, and an XML entity-expansion check.

Three files of plain functions, no React, no network, no dependency. They are a kit: the pieces several SVG units need, so no one of those units owns them.

`svgSize` (the size an SVG is drawn at):
- `SVG_MAX_BYTES`: 5 MiB. An SVG over this many bytes, as sent or after a gzip is opened, with the pictures inside it, is not drawn.
- `MAX_PIXELS`: 16,000,000, the most pixels one picture is drawn with (64 MB of RGBA).
- `DEFAULT_SIZE`: `{ width: 300, height: 150 }`, the picture's own size when its root tag gives none.
- `fitSize(iw, ih, box, maxPixels = MAX_PIXELS)`: the size to draw a picture of intrinsic size `iw` x `ih` at, in a box `{ width, height, dpr, zoom }`. It fits the picture into the box (zoom 1), scales by the zoom, multiplies by the pixel ratio, then caps the pixel count. It returns `{ width, height, cssWidth, cssHeight }`. A size or box value that is not a number above zero is replaced by a default (800 x 600 box, ratio 1, zoom 1, `DEFAULT_SIZE`), so it never returns NaN.
- `overCap(width, height, maxPixels = MAX_PIXELS)`: true when the area is over the cap, and true for a size that is not a number.
- types `DrawBox`, `DrawSize`.

`svgDataUrls` (the `data:` addresses inside an SVG's text; measured against resvg 2.6.2):
- `dataUrlsIn(text)`: every `data:` address, in order, as `{ header, payload }`, with `hostile: true` when a header was too long to read. The text must already have its XML character references and entities turned into characters. A quote or `(` before the address says where the payload ends; with none, the first white space, quote or bracket does.
- `HEAD_CHARS` (4096): how many characters of a payload are decoded to tell what its bytes are. `MAX_HEADER_CHARS` (1024): a header longer than this is hostile.
- `fromBase64(text)`: bytes of a base64 text, read more loosely than resvg reads it. `fromPercent(text)`: bytes of a percent-encoded text. `modesOf(url)`: how a payload may be read (`["base64"]`, `["percent", "base64"]` or `["percent"]`). `decodeUrl(url, mode, chars?)`: the data of an address read one way.
- `unescapeXml(text)`: XML character references (`&lt;`, `&#10;`, `&#x3A;`) turned into characters, one level only; a number that is no character stays as written.
- `dropUrlWhitespace(text)`: every tab, line feed and carriage return removed. `countDataUrls(text)`: how many `data:` the text holds, any case.
- `looksLikeSvg(bytes)`: true for gzip, or text that starts with `<` after a byte-order mark and white space.
- types `DataUrl`, `DataUrlScan`, `Mode`.

`svgEntities` (the XML entities of an SVG, read before the drawing library sees the file):
- `checkEntities(text, limit = MAX_ENTITY_EXPANSION)`: reads the DOCTYPE's internal subset. Plain internal entities are allowed; parameter and external entities, a damaged subset, a circle of entities and entities nested more than 20 deep are `{ error: "unreadable" }`. What the file expands to (every `&name;` in the body, times that entity's expanded length) over the limit is `{ error: "too-big" }`. Otherwise it returns `{ text }`, the document with its entities expanded and the DOCTYPE left out (a document with no DOCTYPE, or none with entities, comes back unchanged). `<!ATTLIST>` defaults are not counted: resvg never applies them.
- `MAX_ENTITY_EXPANSION`: 8 MiB. Type `EntityCheck`.

## What this is not

- Not the SVG bound. It decides nothing about pictures inside an SVG; `svg-bound` does, and uses these functions.
- Not an XML parser and not an SVG renderer. It reads the DOCTYPE with its own small scanner, and the `data:` addresses by text search.
- Not a gzip reader: `looksLikeSvg` only tells gzip from text by its first two bytes.

## How to take it

Package: `@kaigilb/gilbplatformcode-svg-xml-kit`

From a clone of this repository, install the unit's folder:

```sh
npm install --install-links <path-to-the-library>/units/svg-xml-kit
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

In the GilbApp chat, a project folder the chat made already has this line: the bridge writes it when it makes the folder. A coding agent may not write `.npmrc` (Claude Code refuses it as a sensitive file), so when the line is missing it asks you to add it, and until then it passes `--install-links` to every `npm install` and `npm ci`.

The package ships TypeScript source (`src/`); your bundler compiles it. No runtime dependency. A unit that uses it lists it under `peerDependencies` (`^0.1.0`), never under `dependencies`.

## Examples

```ts
import { checkEntities, dataUrlsIn, decodeUrl, fitSize, modesOf, unescapeXml } from "@kaigilb/gilbplatformcode-svg-xml-kit";

// How big to draw a 200 x 100 picture in an 800 x 600 box on a 2x screen:
fitSize(200, 100, { width: 800, height: 600, dpr: 2, zoom: 1 });
// { width: 1600, height: 800, cssWidth: 800, cssHeight: 400 }

// Entities first, then the data: addresses:
const checked = checkEntities(svgText);
if (checked.error) throw new Error(checked.error); // "too-big" or "unreadable"
const { urls, hostile } = dataUrlsIn(unescapeXml(checked.text));
for (const url of urls) {
  for (const mode of modesOf(url)) {
    const bytes = decodeUrl(url, mode, 4096); // the first 4096 characters
  }
}
```

## What the host must supply

- Nothing. No host, no network, no state.

## Do not

- Do not pass `dataUrlsIn` text that still holds XML character references or entities: it finds only what is written as `data:`. Run `checkEntities` and `unescapeXml` first, as `svg-bound` does.
- Do not treat a `data:` MIME type as what the bytes are. The functions read the bytes (`looksLikeSvg`, a picture's size header), never the type.
- Do not rely on `fromBase64` to refuse bad base64: it drops what it cannot read (see Wrong readings).

## Wrong readings

- "`fromBase64` returns null when the text is not base64." Its comment says so, but it never does: it drops every character that is not a base64 letter and trims a last odd character, so what is left always decodes. Text with no base64 letter in it (`!!!`) gives an empty array, not null. A test pins this. The type still says `Uint8Array | null`, and callers' `null` branches are not reached.
- "`=` marks the end." `fromBase64` drops `=` wherever it stands, so `Q=UJD` reads as `QUJD`. This is looser than resvg, on purpose, so the bound never reads less than the drawing library does.
- "`unescapeXml` expands entities." It turns only the five named references and number references; `&amp;lt;` becomes `&lt;`, one level. Entities declared in a DOCTYPE are `checkEntities`'s work.
- "`checkEntities` is free of cost for any file." It counts what entities expand to; it does not bound the file itself. The caller bounds the file's size (`SVG_MAX_BYTES`) first.
- "A `data:` with no comma is an address." It is not: a quote or bracket before a comma, or a header longer than `MAX_HEADER_CHARS` (hostile), ends it.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/lib/fileview/svgSize.ts` lines 1-46 to `src/svgSize.ts`.
- `src/lib/fileview/svgDataUrls.ts` lines 1-162 to `src/svgDataUrls.ts`.
- `src/lib/fileview/svgEntities.ts` lines 1-160 to `src/svgEntities.ts`.
- `src/lib/fileview/svgSize.test.ts` (whole file, unchanged) to `src/svgSize.test.ts`.

Named changes, all in comments (the code, with comments and blank lines stripped, is token-for-token the source's):

- `svgDataUrls.ts` line 1: "the bounds (svgBounds.ts) look at what they hold" now reads "the SVG bound looks at what they hold".
- `svgDataUrls.ts` lines 3, 88 and 115: three internal round tags are removed from the "measured" notes ("B18 Part 0", "B20 Part 0", "B20c Part 0"); the measurements they report stay.

New files: `src/index.ts` (re-exports the three files), `src/svgXmlKit.test.ts` (pins every export), `src/hostAgnostic.test.ts` (the same host-agnostic check test as the other units) and `scripts/check-host-agnostic.mjs`.

None of the three files imports anything, so the unit has no runtime dependency.
