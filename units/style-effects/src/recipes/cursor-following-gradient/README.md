# Cursor-following Gradient

## What it does
A soft glow of the accent colour follows the pointer inside a block. It makes a flat panel feel lit from the mouse.

## Copy
- Copy `style.css` to `src/styles/effects/cursor-following-gradient.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/cursor-following-gradient.css";`.
- Copy `behavior.js` to `src/styles/effects/cursor-following-gradient.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/cursor-following-gradient.js";
useEffect(() => attach(panelRef.current), []);
```

## Apply
One place: put `se-cursor-following-gradient` on the block. `attach()` goes on a block that holds it.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/cursor-following-gradient.css` and `cursor-following-gradient.js`, call the detach function (or remove the `attach()` call), and remove the `se-cursor-following-gradient` classes.

## Reduced motion
A still glow in the middle of the block; it does not follow.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
