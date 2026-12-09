# Magnetic Button

## What it does
A button leans toward the pointer as it comes near, then settles back. Use it for one main button, not a whole toolbar.

## Copy
- Copy `style.css` to `src/styles/effects/magnetic-button.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/magnetic-button.css";`.
- Copy `behavior.js` to `src/styles/effects/magnetic-button.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/magnetic-button.js";
useEffect(() => attach(wrapRef.current, { radius: 90, pull: 0.3 }), []);
```

## Apply
One place: put `se-magnetic-button` on the button. `attach()` goes on a block that holds it.

## Choices
None. Options of `attach()`: `radius` (px where the pull starts, default 90) and `pull` (how far it follows, 0 to 1, default 0.3).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/magnetic-button.css` and `magnetic-button.js`, call the detach function (or remove the `attach()` call), and remove the `se-magnetic-button` classes.

## Reduced motion
The button does not move; `attach()` does nothing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
