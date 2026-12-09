# Back to Top

## What it does
A small button appears after a long scroll and takes the person back to the top of the page.

## Copy
- Copy `style.css` to `src/styles/effects/back-to-top.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/back-to-top.css";`.
- Copy `behavior.js` to `src/styles/effects/back-to-top.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/back-to-top.js";
useEffect(() => attach(document.body, { after: 300 }), []);
```

## Apply
Whole app: add `<button class="se-back-to-top" aria-label="Back to top">Top</button>` to the page.

## Choices
None. Options of `attach()`: `after` (px, default 300) and `scroller` (a scrolling box; default the page).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/back-to-top.css` and `back-to-top.js`, call the detach function (or remove the `attach()` call), and remove the `se-back-to-top` classes.

## Reduced motion
The button shows and hides with no fade, and the jump is instant.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
