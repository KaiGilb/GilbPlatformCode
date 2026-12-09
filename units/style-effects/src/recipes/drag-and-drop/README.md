# Drag and Drop

## What it does
Items can be picked up and dropped in a new place. The keyboard works as well: Space grabs, Up and Down move, Space drops, Escape cancels. A hidden live region says where the item is.

## Copy
- Copy `style.css` to `src/styles/effects/drag-and-drop.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/drag-and-drop.css";`.
- Copy `behavior.js` to `src/styles/effects/drag-and-drop.js`: `import { attach } from "./styles/effects/drag-and-drop.js";`. Call `attach(document.querySelector(".se-drag-and-drop"))` for each list (in a `useEffect`; return the detach as its cleanup).

## Apply
- Put `se-drag-and-drop` on a `<ul>`; each `<li>` gets `se-drag-and-drop__item`. Add `<li class="se-drag-and-drop__status" aria-live="polite">` as a last child (it is invisible). Listen for the `se-reorder` event to save the new order.
- Always keep the keyboard way: it is part of the recipe.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/drag-and-drop.css` and `drag-and-drop.js`, remove the `attach()` call, and remove the classes `se-drag-and-drop` and `se-drag-and-drop__*` from the markup.

## Reduced motion
The lift effect (grow and shadow) is not animated.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
