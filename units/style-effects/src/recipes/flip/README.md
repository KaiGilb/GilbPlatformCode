# FLIP Animation

## What it does
When list items change place, are added or removed, each one glides from its old spot to its new one.
It measures the positions before and after, then plays the move (First, Last, Invert, Play).

## Copy
- Copy `style.css` to `src/styles/effects/flip.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/flip.css";`.
- Also copy `behavior.js` to `src/styles/effects/flip.js` and import it where the block is: `import { attach } from "./styles/effects/flip.js";`. Then call `attach(listElement)` once the list is on the page; keep the returned function and call it on cleanup. In React: `useEffect(() => attach(ref.current), [])`. Give each child a stable `key`, so React moves the elements instead of rebuilding them.

## Apply
One place: put `se-flip` on the list element. Its direct children are animated.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/flip.css` and `flip.js`, remove the `attach()` call and remove the class `se-flip` (and any `se-flip__` classes).

## Reduced motion
`attach()` does nothing; items jump to their new place.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
