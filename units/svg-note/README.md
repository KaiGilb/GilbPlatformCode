Needs: svg-xml-kit

# svg-note

Reads an SVG's text and says what the resvg renderer will not draw (unapplied CSS, animation, script, foreignObject, characters Liberation Sans lacks, other fonts), which Liberation faces it needs, and strips `requiredFeatures` so resvg draws like a browser.

## What this is

Reads an SVG's text and says what the resvg renderer will not draw (unapplied CSS, animation, script, foreignObject, characters Liberation Sans lacks, other fonts), which Liberation faces it needs, and strips `requiredFeatures` so resvg draws like a browser.

resvg (2.6.2) draws an SVG without a browser's help: it applies only part of CSS, runs no animation or script, draws no `foreignObject`, and has only the Liberation Sans faces, so text in another family or in a character those faces lack comes out different or blank. This unit finds those cases from the file's text, so a viewer can say so above the picture. Every scan is pure and linear in the file (a timing test pins that on 5 MiB inputs); nothing is drawn, fetched or parsed into a tree.

What it gives:
1. `svgNote(text)` is `null` when nothing is lost, else `{ line, title }`: `line` is `"Some parts of this picture are not shown."` (something resvg does not draw, CSS it does not apply, or a character Liberation Sans Regular has no glyph for) or, when only that is so, `"Some text is shown in another font."`; `title` lists every reason found in short words (at most 8, then "; and more"). "Not shown" wins.
2. `facesFor(bytes)` names the Liberation files the text needs, in the renderer's order: none for a picture with no text, `LiberationSans-Regular.ttf` for plain text, and Bold, Italic and BoldItalic as the text asks; a gzip gets all four (its text is not read here). `ALL_FACES` and `FACE_FILES` name the four files. A face the look misses is drawn in Regular: cosmetic, never a failure.
3. `dropRequiredFeatures(bytes)` takes the `requiredFeatures` attribute off every start tag except `foreignObject`, because resvg treats an unsupported feature as false (draw.io's trailing `<switch>` then draws its "Text is not SVG" sentence) and a browser treats it as always true. The same array comes back when nothing is taken off.
4. The words: `SVG_PARTS_NOT_SHOWN`, `SVG_OTHER_FONT`, `SVG_SLOW`, `SVG_TOO_BIG`, `SVG_UNREADABLE`.
5. The parts `svgNote` is made of, for a taker who wants one: `unsupportedCss`, `cssParts`, `isSvgTransform`, `isDefaultFont` (CSS resvg does not apply), `otherFamilies`, `hasUnshownCharacter`, `hasGlyph`, `hasText` (text), `undrawnReasons`, `hasUndrawnParts` (animation, script, foreignObject), and the data table `LIBERATION_RANGES`.

## What this is not

- Not a renderer, and not a sanitiser: it does not draw, remove or repair anything, except that `dropRequiredFeatures` removes one attribute.
- Not the size and cost bound: whether an SVG is too big to draw is `svg-bound`.
- Not a check that the picture draws. A file with no note may still draw wrongly, and a note does not mean the picture fails.
- Not a font loader: it names the Liberation files; the host fetches them and gives them to the renderer. The fonts are not in this package.
- Not tied to one resvg version by code, but its lists were measured on resvg 2.6.2; a newer resvg that applies more CSS makes some notes untrue.

## How to take it

Package: `@kaigilb/gilbplatformcode-svg-note`. It needs one library unit, installed first: `svg-xml-kit`. `node scripts/peers.mjs units/svg-note` prints the install line:

```sh
npm install --install-links <path-to-the-library>/units/svg-xml-kit <path-to-the-library>/units/svg-note
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

In the GilbApp chat, a project folder the chat made already has this line: the bridge writes it when it makes the folder. A coding agent may not write `.npmrc` (Claude Code refuses it as a sensitive file), so when the line is missing it asks you to add it, and until then it passes `--install-links` to every `npm install` and `npm ci`.

The package ships TypeScript source (`src/`); your bundler compiles it. A unit that uses `svg-xml-kit` lists it under `peerDependencies` (`^0.1.0`), never under `dependencies`.

To rebuild the coverage table (only if the font changes): `node scripts/build-liberation-coverage.mjs` in a checkout of the library. It reads `test/fixtures/fonts/LiberationSans-Regular.ttf` and writes `src/liberationCoverage.ts`; the test `scripts/liberation-coverage.test.ts` rebuilds the table from the font and compares it byte for byte. The generator and the font are not in the installed package (`files` is `src`).

## Examples

```ts
import { svgNote, facesFor, ALL_FACES, dropRequiredFeatures } from "@kaigilb/gilbplatformcode-svg-note";

const bytes = new Uint8Array(await file.arrayBuffer());
const note = svgNote(new TextDecoder("utf-8").decode(bytes));
if (note) show(note.line, { title: note.title }); // "Some parts of this picture are not shown." and why

const fontFiles = facesFor(bytes); // e.g. ["LiberationSans-Regular.ttf"]; fetch just these
const toDraw = dropRequiredFeatures(bytes); // give these bytes to resvg, with the fonts
```

## What the host must supply

- Nothing. No host, no network, no state. The host decides where the note is shown, how the Liberation font files are fetched (the names come from `facesFor`; the files are Liberation Sans 2.1.5), and runs the size bound (`svg-bound`) before the drawing.

## Do not

- Do not draw the original bytes when you use `dropRequiredFeatures`: draw what it returns.
- Do not read a missing note as "this draws exactly like a browser": it names only what was measured.
- Do not install two copies of `svg-xml-kit`; the unit lists it as a peer so the app has one.
- Do not add the font files to your bundle because this README names them: the unit holds none (the fonts in `test/` are for the unit's own tests).

## Wrong readings

- "Dead exports." `hasUndrawnParts` is exported and used by no code in the unit or its tests beyond its own test; it is kept as the app has it.
- "The words are the app's words." One is changed: `SVG_UNREADABLE` was `"GilbApp can't read this picture."` and is `"The app can't read this picture."`, because a unit names no host.
- "`SVG_SLOW`, `SVG_TOO_BIG` and `SVG_UNREADABLE` are used here." The note never uses them; they sit in the same file because the app's sealed frame and page both read the viewer's words from it.
- "`facesFor` reads a gzip." It does not: it answers all four faces for any gzip.
- "`hasUnshownCharacter` knows every font." It knows Liberation Sans Regular 2.1.5 only (`LIBERATION_RANGES`); a character Bold has and Regular lacks would count as not shown.
- "The timing test checks the app's UTF-16 decode." The app's `utf8Of` is not in this unit; its row is not in the ported test.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/lib/fileview/` to `src/`: `svgNote.ts` (lines 1-24), `svgCss.ts` (1-357), `svgText.ts` (1-212), `svgWords.ts` (1-90), `liberationCoverage.ts` (1-3, generated), `svgFaces.ts` (1-163), `svgRequiredFeatures.ts` (1-66).
- `scripts/build-liberation-coverage.mjs` (1-78) to `scripts/build-liberation-coverage.mjs`.
- Tests ported: `svgCss.test.ts`, `svgFaces.test.ts`, `svgNote.test.ts`, `svgRequiredFeatures.test.ts`, `svgText.test.ts`, `svgWords.test.ts`, `svgScan.timing.test.ts` to `src/`; `scripts/liberation-coverage.test.ts` to `scripts/`.
- Fixtures for the tests: `vendor/fonts/liberation-2.1.5/LiberationSans-Regular.ttf` and `LICENSE` to `test/fixtures/fonts/`.

Named changes:

- `svgText.ts` line 6: `from "./svgDataUrls"` is `from "@kaigilb/gilbplatformcode-svg-xml-kit"`. Nothing else in the code changed, except the next line (with comments stripped it is token-for-token the app's).
- `svgWords.ts` line 4: `SVG_UNREADABLE` is `"The app can't read this picture."` (it was `"GilbApp can't read this picture."`).
- `scripts/build-liberation-coverage.mjs` lines 9-10: `FONT` is `test/fixtures/fonts/LiberationSans-Regular.ttf` and `OUT` is `src/liberationCoverage.ts`. The header the script writes still names `vendor/fonts/liberation-2.1.5/...` (the app's path), so `src/liberationCoverage.ts` is byte-identical to the app's file.
- Comments only: internal batch, round and case tags and scratch paths are removed from the code and the tests' comments and two test titles; the comments of the script and its test name this unit's files.
- Tests: the same inputs and expectations. `svgScan.timing.test.ts` takes `unescapeXml` from `svg-xml-kit` and `boundSvg` from `svg-bound` (dev dependency), and its `utf8Of (UTF-16)` row and import are left out (the app's `useFileViewPhase`). `scripts/liberation-coverage.test.ts` imports `../src/liberationCoverage`. The timing test writes only to the file a person names in `FV_SCAN_REPORT`, and nowhere when it is not set.

New files: `src/index.ts`, `src/svgNoteUnit.test.ts` (pins the exports and the viewer's words, none of which names a host), `src/hostAgnostic.test.ts`, `scripts/check-host-agnostic.mjs` (it allows the import of `svg-xml-kit`), `.npmrc`, `tsconfig.json`, `vitest.config.ts`.

Left out: the Bold, Italic and BoldItalic font files (no test here reads them), and the app's own `utf8Of`.

## Licences

- Liberation Sans 2.1.5 (`test/fixtures/fonts/LiberationSans-Regular.ttf`, with its `LICENSE`) is under the SIL Open Font License 1.1. It is a test fixture only and is not in the installed package.
- `LIBERATION_RANGES` (`src/liberationCoverage.ts`) is data derived from that font: the code points it has a glyph for.
