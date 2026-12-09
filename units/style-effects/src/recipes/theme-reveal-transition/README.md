# Theme Reveal

## What it does
Switching light and dark wipes the new theme out from the toggle button in a circle (or a diagonal, or a fade). Browsers without view transitions switch at once.

## Copy
- Copy `style.css` to `src/styles/effects/theme-reveal-transition.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/theme-reveal-transition.css";`.
- Copy `behavior.js` to `src/styles/effects/theme-reveal-transition.js`, import `attach` from it, and call it in a `useEffect` on the holder, with the detach as its cleanup.

## Apply
Whole app: put `se-theme-reveal-transition` on the element that holds the toggle button, give the button `se-theme-reveal-transition__toggle`, and call `attach(holder)` once. By default it flips `data-theme` on `<html>` between `light` and `dark`; pass `{ apply }` to switch the theme your own way. Do not also switch the theme in the button's own click handler.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-theme-reveal-transition-shape`: `circle`, `diagonal` or `fade` (default `circle`)
- `--se-theme-reveal-transition-duration`: how long the wipe takes (default `500ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/theme-reveal-transition.css` and `theme-reveal-transition.js`, and remove the `attach()` call, and remove the class `se-theme-reveal-transition` and `se-theme-reveal-transition__toggle`.

## Reduced motion
The theme switches at once, with no wipe.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
