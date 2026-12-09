# Image Magnifier

## What it does
A round lens shows a zoomed copy of the part of a picture under the pointer. Use it for products and maps.

## Copy
- Copy `style.css` to `src/styles/effects/image-magnifier.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/image-magnifier.css";`.
- Copy `behavior.js` to `src/styles/effects/image-magnifier.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/image-magnifier.js";
useEffect(() => attach(boxRef.current, { zoom: 2 }), []);
```

## Apply
One place: put `se-image-magnifier` on the box around the picture. Add `aria-hidden` content only; the lens is a copy of what is inside the box.

## Choices
None. Option of `attach()`: `zoom` (default 2).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/image-magnifier.css` and `image-magnifier.js`, call the detach function (or remove the `attach()` call), and remove the `se-image-magnifier` classes.

## Reduced motion
The lens appears with no fade.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
