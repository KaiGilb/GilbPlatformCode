# 3D Tilt

## What it does
A card tilts in 3D toward the pointer and settles back when the pointer leaves. Use it on a few cards or pictures.

## Copy
- Copy `style.css` to `src/styles/effects/3d-tilt.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/3d-tilt.css";`.
- Copy `behavior.js` to `src/styles/effects/3d-tilt.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/3d-tilt.js";
useEffect(() => attach(gridRef.current), []);
```

## Apply
One place: put `se-3d-tilt` on each card. `attach()` goes on a block that holds the cards.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-3d-tilt-angle`: the largest tilt (default `10deg`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/3d-tilt.css` and `3d-tilt.js`, call the detach function (or remove the `attach()` call), and remove the `se-3d-tilt` classes.

## Reduced motion
The card stays flat; `attach()` does nothing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
