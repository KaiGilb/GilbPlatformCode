# file-view-image

Shows a picture from a blob: URL in a plain <img> (nothing in it runs): fit or actual size, click to toggle, drag to move, given up after 20 s without decoding; with zoom steps.

## What this is

Shows a picture from a blob: URL in a plain <img> (nothing in it runs): fit or actual size, click to toggle, drag to move, given up after 20 s without decoding; with zoom steps.

- `ImageView` (default export too): props `blob` (the picture's bytes as a `Blob`; its type is set by the caller, never the file's own claim), `alt`, `scale`, `onToggle`, `onNatural(width)`, `onUndecodable`, and the optional `onFit(scale)`. It makes a `blob:` URL (and revokes it when the blob changes or the view goes), decodes the picture off the page before putting it in the box (the box says "Opening…" until then), and draws it in an `<img>` only, so an SVG never runs a script there. `scale` is `null` for fit (the picture is shown as large as the box allows, with `onFit` told the scale it is shown at), else a multiple of the picture's own width (width = natural width times `scale`). A click on the picture calls `onToggle` (fit to actual size and back). When the picture is larger than the box, a drag with the mouse or one finger moves it; a press that moves 4 px or less is a click, more is a drag and is not a click. A picture that has not decoded in 20 s, or whose `<img>` errors, calls `onUndecodable`.
- `useImageZoom()`: the zoom state a host keeps beside `ImageView`: `scale`, `setScale`, `natural`, `setNatural`, `setFitScale`, `stepZoom(1 | -1)` (to the next larger or smaller step, from what the person sees: the fit scale when `scale` is null), and `percent` (rounded). `ZOOM_STEPS` is `[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]`. The type `ImageZoom` is the hook's result.

## What this is not

- Not a viewer that runs a file's code. It never uses `<object>`, `<iframe>` or `<embed>`; the sealed frame holds those viewers.
- Not the full-screen photo viewer: `picture-viewer` and `vault-picture-viewer` (library) are lightboxes with swipe, pinch and full screen, with no bound check and no 20 s give-up. Not the same.
- Not `image-displayable` (library): that asks the browser whether it can paint bytes and has no time limit; this unit gives up after 20 s. Not the same.
- Not the toolbar. The zoom buttons, the percent label and the choice of fit or actual size are the host's; this unit holds the state (`useImageZoom`) and the picture.
- Not the picture-size check (`picture-bound`) that decides whether a picture is too large to open.

## How to take it

Package: `@kaigilb/gilbplatformcode-file-view-image`

From a clone of this repository, install the unit's folder:

```sh
npm install --install-links react@^19.0.0 <path-to-the-library>/units/file-view-image
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

The package ships TypeScript source (`src/`); your bundler compiles it. React 19 is a peer.

### Styling

Tailwind utility classes over CSS variables, no stylesheet of its own. With Tailwind v4, add the unit's source to the scan: `@source "<path>/units/file-view-image/src";`. The page must define `--ink-soft` (the "Opening…" line). Without Tailwind the picture still draws, but fit does not constrain it: add your own rule for `[data-size="fit"]` (max-width and max-height 100%). The component fills its parent (`h-full w-full`): give the parent a height. The test id `file-view-image` is on the box.

## Examples

```tsx
import { useState } from "react";
import ImageView, { useImageZoom } from "@kaigilb/gilbplatformcode-file-view-image";

function Picture({ blob, name }: { blob: Blob; name: string }) {
  const zoom = useImageZoom();
  const [failed, setFailed] = useState(false);
  if (failed) return <p>This picture could not be shown.</p>;
  return (
    <div style={{ height: 480 }}>
      <button onClick={() => zoom.stepZoom(-1)}>-</button>
      <span>{zoom.percent}%</span>
      <button onClick={() => zoom.stepZoom(1)}>+</button>
      <ImageView
        blob={blob}
        alt={name}
        scale={zoom.scale}
        onToggle={() => zoom.setScale(zoom.scale === null ? 1 : null)}
        onNatural={zoom.setNatural}
        onFit={zoom.setFitScale}
        onUndecodable={() => setFailed(true)}
      />
    </div>
  );
}
```

## What the host must supply

Nothing to call: the unit has no host members and reaches no network or app. The host passes the `Blob`, owns the zoom state (`useImageZoom` or its own), and decides what to show when `onUndecodable` is called. It needs the CSS variable above and a parent with a height. The browser must have `URL.createObjectURL` (every real browser does).

## Do not

- Do not give the unit a URL the page does not own, and do not hand it a `Blob` whose type you took from the file's own claim: set the MIME yourself.
- Do not swap the `<img>` for an `<object>`, `<iframe>` or `<embed>`: an SVG is safe here only because an `<img>` never runs its scripts.
- Do not pass an `onFit` that changes on every render and expect the report to run once: it runs again whenever the function changes. `setFitScale` from `useImageZoom` is stable.
- Do not read `onUndecodable` as "the file is bad": it is also called after 20 s of waiting.

## Wrong readings

These are kept as the source app has them (extraction does not fix them); each is on the list for the owner.

- "`ZOOM_STEPS` here is the one zoom list." It is one of four copies of the name in the source app, and they are not all equal. This unit's `[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]` is the same as the SVG frame's (`fileview-frames/svg.ts`); the PDF frame's (`fileview-frames/pdf.ts`) and the Office frame's (`fileview-frames/office/host.ts`) both add 1.25: `[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]`. Do not merge them: the steps differ by viewer.
- "This is `image-displayable`." It is not: this unit's decode gives up after `DECODE_LIMIT_MS` = 20,000 ms and calls `onUndecodable`; `image-displayable` has no time limit. A browser with no `Image.decode` shows the picture at once, with no wait and no 20 s limit.
- "Click always toggles." A click that follows a drag of more than 4 px (the sum of the horizontal and vertical move) is not a click. The slop is the sum of the two moves, not the distance.
- "A fit picture can be dragged." Not in fit: the box does not scroll, so only an actual-size picture is moved.
- "`onNatural` gives the picture's size." It gives the natural width only.
- When the 20 s timer fires, the "Opening…" line stays until the host removes the view.

## Where it came from

The GilbApp file viewer, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/components/fileview/ImageView.tsx` (lines 1 to 167) to `src/ImageView.tsx`.
- `src/components/fileview/useImageZoom.ts` (1 to 17) to `src/useImageZoom.ts`.

Copied by script, no code changed. (The app tests these through its whole-viewer test, which comes with the engine; the tests here are new.)

Named changes: none.

## Tests

20 tests in 2 files (`npx vitest run`), all added (the app has no tests of these two files alone).

`ImageView.test.tsx` (12): "renders an <img> with the blob: src and the alt, and nothing that runs"; "says Opening until the picture has decoded"; "fits when scale is null: data-size fit and no width set"; "at a scale its width is the natural width times the scale"; "a press and release that moves less than the slop is a click: onToggle once"; "a drag of more than the slop is not a click: onToggle is not called"; "a drag scrolls the box against the pointer"; "in fit there is no drag: the pointer does not move the box"; "an image that never decodes is given up on after 20 s, not before" (fake timers); "a picture whose decode is refused reports failure at once"; "an <img> error reports failure"; "revokes the blob: URL when it unmounts".

`useImageZoom.test.tsx` (8): "the steps are 0.25 up to 4, with 1.5 among them"; "starts at fit: scale null, 100 percent"; "stepZoom(1) from fit scale 1 goes to 1.5"; "stepZoom(-1) from 0.25 stays at 0.25 (no smaller step)"; "stepZoom(1) from 4 stays at 4"; "steps start from what the person sees: fit shown at 0.6 steps up to 0.75 and down to 0.5"; "percent rounds"; "an own scale beats the fit scale".

jsdom has no `PointerEvent`, `createObjectURL` or `Image.decode`: the tests define them as stand-ins.

Mutation checks are logged outside the unit; the dispatcher's own are the ones that count.
