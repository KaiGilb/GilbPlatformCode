# Scrollytelling

## What it does
A story in steps: the text scrolls, and the picture beside it changes with each step.

## Copy
- Copy `style.css` to `src/styles/effects/scrollytelling.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scrollytelling.css";`.
- Copy `behavior.js` to `src/styles/effects/scrollytelling.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/scrollytelling.js";
useEffect(() => attach(storyRef.current), []);
```

## Apply
One place: put `se-scrollytelling` on the wrapper, `se-scrollytelling__figure` on the pinned picture (with an `<i>` inside for the bar) and `se-scrollytelling__step` on each paragraph.

## Choices
None. Option of `attach()`: `scroller` (the scrolling box the steps live in; default the page).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scrollytelling.css` and `scrollytelling.js`, call the detach function (or remove the `attach()` call), and remove the `se-scrollytelling` classes.

## Reduced motion
The picture changes at once, with no easing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
