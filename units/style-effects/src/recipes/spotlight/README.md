# Spotlight Effect

## What it does
A pool of light on a card that follows the pointer. Makes a grid of cards feel alive.

## Copy
- Copy `style.css` to `src/styles/effects/spotlight.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/spotlight.css";`.
- Copy `behavior.js` to `src/styles/effects/spotlight.js` and call `attach()` as shown under Apply.

## Apply
One place: put `se-spotlight` on each card. Then call `attach(grid)` on the element that holds the cards.
```js
import { attach } from "./styles/effects/spotlight.js";
useEffect(() => attach(gridRef.current), []); // attach returns the cleanup
```

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/spotlight.css` and `spotlight.js`, remove the `attach()` call, and remove the class `se-spotlight`.

## Reduced motion
The light stops following the pointer and rests softly at the top of each card.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
