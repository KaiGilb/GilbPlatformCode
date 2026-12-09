# Undo Pattern

## What it does
Instead of asking Are you sure, do the action and offer Undo for a few seconds. Faster and kinder. A row is hidden at once; after the wait the delete is final.

## Copy
- Copy `style.css` to `src/styles/effects/undo-pattern.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/undo-pattern.css";`.
- Copy `behavior.js` to `src/styles/effects/undo-pattern.js`: `import { attach } from "./styles/effects/undo-pattern.js";`. Call `attach(document.querySelector(".se-undo-pattern"))` (in a `useEffect`; return the detach as its cleanup).

## Apply
- Put `se-undo-pattern` on the list block. Each row is `<div class="se-undo-pattern__item">` with a `<button data-se-delete>`. Add one `<div class="se-undo-pattern__bar" hidden>` with `<span class="se-undo-pattern__message">` and `<button data-se-undo>Undo</button>`.
- Listen for `se-undo-commit` (with `event.detail.row`) to really delete on the server. Options: `{ wait: 5000 }` in ms.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/undo-pattern.css` and `undo-pattern.js`, remove the `attach()` call, and remove the classes `se-undo-pattern` and `se-undo-pattern__*` from the markup.

## Reduced motion
The bar appears with no slide.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
