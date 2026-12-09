# Cursor Trail

## What it does
A soft chain of dots follows the pointer around an area. Decoration for creative sites, not for work tools.

## Copy
- Copy `style.css` to `src/styles/effects/cursor-trail.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/cursor-trail.css";`.
- Copy `behavior.js` to `src/styles/effects/cursor-trail.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/cursor-trail.js";
useEffect(() => attach(areaRef.current, { count: 8 }), []);
```

## Apply
Whole app or one place: put `se-cursor-trail` on the area (the app's root element for the whole app). The area must not scroll inside itself.

## Choices
None. Option of `attach()`: `count` (dots in the chain, default 8).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/cursor-trail.css` and `cursor-trail.js`, call the detach function (or remove the `attach()` call), and remove the `se-cursor-trail` classes.

## Reduced motion
No trail; `attach()` does nothing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
