# Shared Element Transition

## What it does
A card in a list seems to grow into its detail view instead of vanishing, and shrinks back on return. It uses the browser's view transition.
Browsers without it just switch between the views.

## Copy
- Copy `style.css` to `src/styles/effects/shared-element-transition.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/shared-element-transition.css";`.
- Also copy `behavior.js` to `src/styles/effects/shared-element-transition.js` and import it where the block is: `import { attach } from "./styles/effects/shared-element-transition.js";`. Then call `attach(rootElement)` once the block is on the page; keep the returned function and call it on cleanup. In React: `useEffect(() => attach(ref.current), [])` (the effect then returns the detach).

## Apply
One place: put `se-shared-element-transition` on a block with a `se-shared-element-transition__list` holding the `se-shared-element-transition__item` buttons, one `se-shared-element-transition__detail` view, and a `se-shared-element-transition__back` button inside the detail. Opening sets `data-se-open` on the block.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/shared-element-transition.css` and `shared-element-transition.js`, remove the `attach()` call and remove the class `se-shared-element-transition` (and any `se-shared-element-transition__` classes).

## Reduced motion
`attach()` still switches the views, with no transition.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
