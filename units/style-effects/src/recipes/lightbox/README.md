# Lightbox

## What it does
A picture opens large over a dimmed page, with a close button, arrows to the next one and a count. Left and Right keys work too.

## Copy
- Copy `style.css` to `src/styles/effects/lightbox.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/lightbox.css";`.
- Copy `behavior.js` to `src/styles/effects/lightbox.js`: `import { attach } from "./styles/effects/lightbox.js";`. Call `attach(document.querySelector(".se-lightbox"))` once the page is ready (in a `useEffect`; return the detach as its cleanup).

## Apply
- Wrap the thumbnails and the viewer in `se-lightbox`. Each thumbnail is a button with `data-se-open="0"` (its number). Inside: `se-lightbox__scrim`, and `se-lightbox__panel` (`role="dialog"`, `aria-modal="true"`, `aria-label`, `tabindex="-1"`) holding one `se-lightbox__slide` figure per picture (a picture with real `alt` text, and a `figcaption`), three `se-lightbox__btn` buttons with `data-se-prev`, `data-se-next`, `data-se-close` and `aria-label`, and a `se-lightbox__count`.
- Keys: Escape closes, Left and Right change picture, Tab stays inside; focus returns to the thumbnail.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/lightbox.css` and `lightbox.js`, remove the `attach()` call, and remove the classes `se-lightbox` and `se-lightbox__*` from the markup.

## Reduced motion
The fade stops; the viewer just appears and disappears.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
