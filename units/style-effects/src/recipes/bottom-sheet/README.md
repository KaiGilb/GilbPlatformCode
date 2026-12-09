# Bottom Sheet

## What it does
A panel that slides up from the bottom edge for choices or details, with the page dimmed behind it. Easy to reach with a thumb.

## Copy
- Copy `style.css` to `src/styles/effects/bottom-sheet.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/bottom-sheet.css";`.
- Copy `behavior.js` to `src/styles/effects/bottom-sheet.js`: `import { attach } from "./styles/effects/bottom-sheet.js";`. Call `attach(document.querySelector(".se-bottom-sheet"))` once the page is ready (in a `useEffect`; return the detach as its cleanup).

## Apply
- Wrap the opener and the sheet in `se-bottom-sheet`. Inside: a button with `data-se-open`, a `se-bottom-sheet__scrim` div, and `se-bottom-sheet__panel` (give it `role="dialog"`, `aria-modal="true"`, `aria-label` and `tabindex="-1"`) holding a `se-bottom-sheet__grip` and your content with a button that has `data-se-close`.
- Keys: Escape and a click on the dimmed page close it; Tab stays inside while it is open; focus returns to the opener.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/bottom-sheet.css` and `bottom-sheet.js`, remove the `attach()` call, and remove the classes `se-bottom-sheet` and `se-bottom-sheet__*` from the markup.

## Reduced motion
The slide and fade stop; the sheet just appears and disappears.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
