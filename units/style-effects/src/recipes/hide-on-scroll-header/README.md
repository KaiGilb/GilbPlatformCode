# Hide-on-scroll Header

## What it does
The header slides away when scrolling down and comes back when scrolling up. It also shows while the keyboard is inside it.

## Copy
- Copy `style.css` to `src/styles/effects/hide-on-scroll-header.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/hide-on-scroll-header.css";`.
- Copy `behavior.js` to `src/styles/effects/hide-on-scroll-header.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/hide-on-scroll-header.js";
useEffect(() => attach(document.documentElement, { after: 60 }), []);
```

## Apply
One place: put `se-hide-on-scroll-header` on the header. `attach()` gets the scrolling box, or `document.documentElement` for the page.

## Choices
None. Option of `attach()`: `after` (px before it may hide, default 60).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/hide-on-scroll-header.css` and `hide-on-scroll-header.js`, call the detach function (or remove the `attach()` call), and remove the `se-hide-on-scroll-header` classes.

## Reduced motion
The header still hides and returns, with no slide.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
