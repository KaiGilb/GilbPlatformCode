# Particle Trail

## What it does
Small sparks fall from the pointer as it moves. Play only: use it on a landing page or a game.

## Copy
- Copy `style.css` to `src/styles/effects/particle-trail.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/particle-trail.css";`.
- Copy `behavior.js` to `src/styles/effects/particle-trail.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/particle-trail.js";
useEffect(() => attach(areaRef.current, { max: 30 }), []);
```

## Apply
Whole app or one place: put `se-particle-trail` on the area (the app's root element for the whole app).

## Choices
None. Option of `attach()`: `max` (sparks alive at once, default 30).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/particle-trail.css` and `particle-trail.js`, call the detach function (or remove the `attach()` call), and remove the `se-particle-trail` classes.

## Reduced motion
No sparks; `attach()` does nothing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
