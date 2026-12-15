# picture-bound

Reads a picture's size, frame count and bit depth from its own bytes, without decoding it, and refuses a picture that would cost more than 49 million pixels (weighted by bit depth) to decode.

## What this is

Reads a picture's size, frame count and bit depth from its own bytes, without decoding it, and refuses a picture that would cost more than 49 million pixels (weighted by bit depth) to decode.

A small file can claim billions of pixels. This unit reads the header (and, for animations and some formats, the later chunks) of the bytes you give it and says how many pixels, frames and bits per channel the picture will cost, so an app can refuse before the browser or an SVG renderer is asked to decode it. Pure functions: bytes in, a verdict out. No React, no network, no state. It fails closed: bytes it cannot size are "unreadable", never passed on.

- `plainImageRefusal(bytes)`: the decision for a picture opened on its own. `null` when the browser may decode it; `"too-big"` or `"unreadable"` when not. It sizes PNG, APNG, GIF, JPEG, WebP, AVIF, HEIC/HEIF, BMP and ICO/CUR; everything else (unknown bytes, TIFF, JPEG XL, SVG, HTML, PDF) is `"unreadable"`. Pass the WHOLE file's bytes. The bounds, in `PLAIN_MAX_*`: more than `PLAIN_MAX_FRAMES` (1000) frames; frames times the largest frame's pixels over `PLAIN_MAX_FRAME_PIXELS` (1,000,000,000); an animation with a frame over `PLAIN_MAX_ANIMATED_FRAME_PIXELS` (10,000,000); and pixels times a weight over `PLAIN_MAX_WEIGHTED` (49,000,000). `depthWeight(bits)` is the weight: 1 for 8 bits a channel or fewer, 2 for more (a 12-bit JPEG, a 10-bit HEIC, a 16-bit PNG, a 64-bit-pixel BMP).
- `readImageSize(bytes)`: `{ width, height }` from the header of a PNG, GIF, BMP, JPEG, WebP, AVIF/HEIC or ICO, or `null` when short, damaged or of another kind. `sniff(bytes)` is the same with the format name and the reader: `{ format, size, r }`.
- `jpegLargestFrame(bytes)` and `jpegFrames(bytes)`: the largest, and every, plausible JPEG frame header anywhere in the bytes, with the sample precision. A browser's decoder may read a frame header the first-frame walker never reaches, so the bound takes the largest.
- `heifLargest(bytes)` and `heifBitDepth(bytes)`: the largest `ispe` box of an HEIF-family file (a grid has one for its tiles and one for the whole picture) and the largest `pixi` bit depth.
- `scanRaster(bytes)` and `isRasterMagic(bytes)`: what a PNG, JPEG, GIF or WebP costs a drawing library such as resvg: `{ pixels, frames }` over every frame, or `"unreadable"` when the bytes start like one of the four and no size can be read, or `null` for another kind.
- `MAX_PICTURE_PIXELS` (100,000,000) and `tooManyPixels(bytes)`: kept from the app, unused there (see Wrong readings).

## What this is not

- Not a decoder, and not a viewer. It never decodes a pixel.
- Not the SVG bound. A picture embedded in an SVG has its own limits (50 million pixels each, 100 million in all, nesting 4 deep); that is `svg-bound`, which uses `scanRaster` from here.
- Not a promise that the browser can show the picture. HEIC passes the bound, and only Safari decodes it.

## How to take it

Package: `@kaigilb/gilbplatformcode-picture-bound`

From a clone of this repository, install the unit's folder:

```sh
npm install --install-links <path-to-the-library>/units/picture-bound
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

In the GilbApp chat, a project folder the chat made already has this line: the bridge writes it when it makes the folder. A coding agent may not write `.npmrc` (Claude Code refuses it as a sensitive file), so when the line is missing it asks you to add it, and until then it passes `--install-links` to every `npm install` and `npm ci`.

The package ships TypeScript source (`src/`); your bundler compiles it. No runtime dependency. A unit that uses it lists it under `peerDependencies` (`^0.1.0`), never under `dependencies`.

## Examples

```ts
import { plainImageRefusal, readImageSize } from "@kaigilb/gilbplatformcode-picture-bound";

const bytes = new Uint8Array(await file.arrayBuffer()); // the whole file
const refusal = plainImageRefusal(bytes);
if (refusal === "too-big") show("This picture is too large to show.");
else if (refusal === "unreadable") show("This file is not a picture we can size.");
else img.src = URL.createObjectURL(file); // the browser may decode it

readImageSize(bytes); // { width: 4032, height: 3024 } or null
```

## What the host must supply

- Nothing. No host, no network, no state. The host hands over the picture's bytes and decides what to say for each answer.

## Do not

- Do not pass only the first few kilobytes: a later frame header, image descriptor or chunk counts, and the check must see them. The app's own file limit (50 MiB) is what caps the bytes.
- Do not call the browser's decode on a picture whose `plainImageRefusal` is not `null`.
- Do not treat `"unreadable"` as "not a picture": a damaged or unsupported kind is refused on purpose.
- Do not use `tooManyPixels` as the bound: it is the 100 million line and is not used by `plainImageRefusal`.

## Wrong readings

- "`MAX_PICTURE_PIXELS` and `tooManyPixels` are the bound." They are exported and tested here, as in the app, and are unused there: the app's check is `plainImageRefusal`, which refuses at 49 million weighted pixels. Kept from the app, unused there. A test pins the 100 million line apart from the 49 million one.
- "An icon's size is its bitmap's size." The size of a bitmap inside an ICO is read from a header whose height counts the mask too, so the real 4 x 4 icon in the tests reads 4 x 8. The bound errs high, not low.
- "The plain bound and the SVG bound are one number." They are not: 49 million weighted pixels for a picture on its own, 50 million for a picture embedded in an SVG (`svg-bound`).
- "A JPEG's size is the first frame header's." `readImageSize` follows the first frame header the way resvg's decoder does; `plainImageRefusal` and `scanRaster` also take the largest plausible frame header anywhere.
- "HEIC and TIFF are treated alike." HEIC is sized and passed to the browser; TIFF and JPEG XL are `"unreadable"`, though some browsers decode them.

## Where it came from

GilbApp (private repo KaiGilb/GilbApp), commit `e45779dfba74085f10844e122e00acb6f3b41230`, all under `src/lib/fileview/`:

- `imageSize.ts` lines 1-204 to `src/imageSize.ts`.
- `rasterScan.ts` lines 1-116 to `src/rasterScan.ts`.
- `plainImage.ts` lines 1-70 to `src/plainImage.ts`.
- `plainShapes.testkit.ts` lines 1-72 to `test/plainShapes.testkit.ts` (a test helper that builds pictures in code; not exported).
- `imageSize.test.ts`, `imageSize.plain.test.ts`, `plainImage.test.ts` to `src/` (ported; no other test imports only these three files).

Named changes:

- Code: none. With comments and blank lines stripped, the three source files are token-for-token the app's. The dead exports `MAX_PICTURE_PIXELS` and `tooManyPixels` (`imageSize.ts` lines 8 and 201) stay exported.
- Comments only: internal batch, round and measurement-file tags (B20 to B24b, "Part 0", "round 9, F1", `b23/...`, `b24/...`) are removed from the comments of the four source files, and "plain viewer" and "ImageView" are reworded to "plain-picture check" and "the decode"; the measurements stay.
- Tests: the same inputs and expectations. Test titles and comments lose the same internal tags. The tests sit in `src/`, the helper and fixtures under `test/`, so three paths changed: `./plainShapes.testkit` is `../test/plainShapes.testkit`, and the fixture folders are `../test/__fixtures__/heic` and `../test/__fixtures__`. Two test titles name where the HEIC fixtures came from, now "sips from a 320 x 200 JPEG" and "sips, from a made-up 1100 x 300 picture".
- Fixtures: `photo-320x200.heic` and `os2-dib16-100x100.bmp` are the app's own, copied as they are (a drawn gradient with the word PHOTO on it, and a small dark bitmap). The grid HEIC fixture is a made-up picture made the same way (sips, 1100 x 300, 512 tiles); the app's own fixture shows a private document and is not shared. The made-up one is stripes, a circle and a bar with no text; `heifLargest` reads 1100 x 300, `readImageSize` reads the 512 x 512 tile, and the test's `ispe` search finds the 1100 offset, as the app's file does.

New files: `src/index.ts` (re-exports the three files), `src/pictureBound.test.ts` (pins every export the ported tests do not reach), `src/hostAgnostic.test.ts` and `scripts/check-host-agnostic.mjs`.
