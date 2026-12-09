# Debounce

## What it does
Waits until the person stops typing before searching or saving. Fewer flickers and fewer server calls. A thin bar shows the wait.

## Copy
- Copy `style.css` to `src/styles/effects/debounce.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/debounce.css";`.
- Copy `behavior.js` to `src/styles/effects/debounce.js`: `import { attach } from "./styles/effects/debounce.js";`. Call `attach(document.querySelector(".se-debounce"))` for each field (in a `useEffect`; return the detach as its cleanup).

## Apply
Put `se-debounce` on a block holding `<input class="se-debounce__input" aria-label="...">`, `<div class="se-debounce__bar">` and `<div class="se-debounce__status" aria-live="polite">`. Listen for the `se-debounce` event on the block and search there with `event.detail.value`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-debounce-wait`: how long to wait after the last key (default `300ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/debounce.css` and `debounce.js`, remove the `attach()` call, and remove the classes `se-debounce` and `se-debounce__*` from the markup.

## Reduced motion
The bar does not run; it shows steady while waiting. The wait itself is unchanged, because it is timing, not motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
