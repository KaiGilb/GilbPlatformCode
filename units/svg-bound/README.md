Needs: picture-bound, svg-xml-kit

# svg-bound

Checks an SVG file before it is drawn and refuses one whose embedded pictures, nesting, entity expansion or frames would cost too much: at most 50 million pixels per embedded picture, 100 million in all, nesting 4 deep.

## What this is

Checks an SVG file before it is drawn and refuses one whose embedded pictures, nesting, entity expansion or frames would cost too much: at most 50 million pixels per embedded picture, 100 million in all, nesting 4 deep.

A short SVG can ask a drawing library for gigabytes: a gzip that opens to hundreds of megabytes, XML entities that expand a billion-fold, a `data:` picture whose header claims 40,000 x 40,000 pixels, an animation of a thousand frames, or SVGs nested inside SVGs. `boundSvg(bytes)` looks at the BYTES first and answers with the bytes to draw (a gzip opened), or `"too-big"` or `"unreadable"`. It fails closed: bytes that start like a picture and whose size cannot be read are `"unreadable"`, never left to the drawing library. Pure: no drawing library in it, no React, no network.

What it does, in order:
1. A gzip is opened here, piece by piece, and stopped as soon as it passes `SVG_MAX_BYTES` (5 MiB; a 5 MiB file can mean 600 MB).
2. XML entities are counted (what they expand to must stay under 8 MiB); parameter and external entities are refused.
3. Every `data:` address inside, whatever its MIME type, is found in text where character references and entities are turned into characters (the library draws `data&#58;image/png`); a text that holds more `data:` after that than before is refused. Each is told by its BYTES. A PNG, JPEG, GIF or WebP has its size read from its whole bytes: one over `MAX_SVG_PICTURE_PIXELS` (50,000,000), or all together over `MAX_ALL_PICTURE_PIXELS` (100,000,000), or over `MAX_FRAMES` (1000) frames, or frames times pixels over 100,000,000, is `"too-big"`.
4. Every SVG inside (gzip, or text that starts with `<`) goes through 1 to 4 again, at most `MAX_NESTING` (4) levels deep, and its decoded bytes count toward the same 5 MiB.

Exports: `boundSvg`, `MAX_NESTING`, `MAX_SVG_PICTURE_PIXELS`, `MAX_ALL_PICTURE_PIXELS`, `MAX_FRAMES` and the type `Bounded`.

## What this is not

- Not the bound for a picture opened on its own: that is `picture-bound` (49 million weighted pixels), which this unit uses for the embedded ones.
- Not a renderer, and not a sanitiser. It does not remove scripts or external references; it only bounds what the drawing library is asked to allocate.
- Not a check of what the drawing library cannot draw (fonts, CSS features): that is a different unit.
- Not a check that the SVG draws. A file that passes may still fail to draw.

## How to take it

Package: `@kaigilb/gilbplatformcode-svg-bound`. It needs two library units, installed first: `picture-bound` and `svg-xml-kit`. `node scripts/peers.mjs svg-bound` prints the install line:

```sh
npm install --install-links <path-to-the-library>/units/picture-bound <path-to-the-library>/units/svg-xml-kit <path-to-the-library>/units/svg-bound
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

In the GilbApp chat, a project folder the chat made already has this line: the bridge writes it when it makes the folder. A coding agent may not write `.npmrc` (Claude Code refuses it as a sensitive file), so when the line is missing it asks you to add it, and until then it passes `--install-links` to every `npm install` and `npm ci`.

The package ships TypeScript source (`src/`); your bundler compiles it. It needs `DecompressionStream` (browsers, workers and Node 18 or later). A unit that uses it lists it under `peerDependencies` (`^0.1.0`), never under `dependencies`.

## Examples

```ts
import { boundSvg } from "@kaigilb/gilbplatformcode-svg-bound";

const bytes = new Uint8Array(await file.arrayBuffer());
const bounded = await boundSvg(bytes);
if (bounded === "too-big") show("This picture is too large to draw.");
else if (bounded === "unreadable") show("This file cannot be read safely.");
else draw(bounded); // the bytes to draw: the same bytes, or a gzip opened
```

## What the host must supply

- Nothing. No host, no network, no state. The host chooses what to say for `"too-big"` and `"unreadable"`, and runs the check before the drawing library sees the bytes (the app ran it first thing in its SVG worker).

## Do not

- Do not hand the drawing library the original bytes after a gzip: draw what `boundSvg` returns.
- Do not skip the check for a file you made yourself: the bound is on bytes, not on who wrote them.
- Do not use this as the bound for a plain picture: the numbers differ (see Wrong readings).
- Do not install two copies of `svg-xml-kit` or `picture-bound`; the unit lists them as peers so the app has one of each.

## Wrong readings

- "50 million pixels is the bound for every picture." It is the bound for a picture inside an SVG. A picture opened on its own has 49 million weighted pixels (`picture-bound`); the two numbers are different on purpose.
- "A gzip is only bounded by the 5 MiB file limit." The limit is on what it OPENS to, and on every nested SVG together: they share one budget.
- "`unreadable` means not an SVG." It also means an SVG that holds a hostile or damaged part: a picture with no readable size, a character reference that hides a `data:`, gzip inside gzip, a `data:` header over 1024 characters, entities in a circle.
- "The timing test ships with this unit." It does not: it imports other SVG code and app code (see Where it came from).

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/lib/fileview/svgBounds.ts` lines 1-198 to `src/svgBounds.ts`.
- Tests ported to `src/`: `svgBounds.test.ts`, `svgBounds.raster.test.ts`, `svgBounds.whitespace.test.ts`.
- Fixtures: the five files `svgBounds.test.ts` reads by name, from `src/lib/fileview/__fixtures__/belt/`, to `test/__fixtures__/belt/`: `b21-png-exactly-50000000px-allowed-edge.svg`, `b21-two-png-49.9MP-allowed.svg`, `b21-two-png-exactly-50MP-100MP-allowed-edge.svg`, `qa6-h25-png-exactly-100000000px-allowed-edge.svg`, `qa6-h26-two-png-99MP-198MP-allowed.svg`. Each is a tiny SVG of one or two PNG headers with no text.

Named changes:

- The five imports of `svgBounds.ts` (lines 11-15) name packages and not relative files; nothing else in the code changed (with comments stripped it is token-for-token the app's).
  - `from "./svgDataUrls"` is `from "@kaigilb/gilbplatformcode-svg-xml-kit"` (line 11)
  - `from "./svgEntities"` is `from "@kaigilb/gilbplatformcode-svg-xml-kit"` (line 12)
  - `from "./imageSize"` is `from "@kaigilb/gilbplatformcode-picture-bound"` (line 13)
  - `from "./rasterScan"` is `from "@kaigilb/gilbplatformcode-picture-bound"` (line 14)
  - `from "./svgSize"` is `from "@kaigilb/gilbplatformcode-svg-xml-kit"` (line 15)
- Comments only: internal batch, round and case tags (B20 to B21, QA round 7, h10 to h19) are removed from `svgBounds.ts` and from the tests' comments and titles; file names of other units' files are reworded ("svgEntities.ts" is "svg-xml-kit's svgEntities", "rasterScan.ts" is "picture-bound's rasterScan").
- Tests: the same inputs and expectations. The imports of `./imageSize`, `./svgEntities`, `./svgSize` and `./rasterScan` are the packages', and the fixtures are read from `../test/__fixtures__/belt` (the tests sit in `src/`, the fixtures under `test/`).

New files: `src/index.ts`, `src/svgBound.test.ts` (pins the exports and the byte limits at their edges), `src/hostAgnostic.test.ts`, `scripts/check-host-agnostic.mjs` (it allows imports of the two peer packages).

Left out:

- `svgBounds.belt.test.ts`: it needs the real resvg renderer and the app's `scripts/meter/fileview-belt-render.mjs`; it moves to the later `svg-frame` batch where resvg is a peer. It also names a machine path at its line 19, which must never ship. The other 164 belt fixtures stay with it.
- `svgScan.timing.test.ts`: it times `boundSvg` together with the SVG note, CSS, text, font and required-features scans and the app's `utf8Of`, so it needs units that are not shared yet; it moves to the `svg-note` batch.
