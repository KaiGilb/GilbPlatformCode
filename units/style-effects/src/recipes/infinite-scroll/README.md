# Infinite Scroll

## What it does
More items load as the person nears the end of a list. Give long lists a way to jump or stop.

## Copy
- Copy `style.css` to `src/styles/effects/infinite-scroll.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/infinite-scroll.css";`.
- Copy `behavior.js` to `src/styles/effects/infinite-scroll.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/infinite-scroll.js";
useEffect(() => attach(listRef.current, { loadMore: () => fetchNextPage() }), []);
```

## Apply
One place: put `se-infinite-scroll` on the wrapper, `se-infinite-scroll__item` on each row, and an empty `<span class="se-infinite-scroll__sentinel"></span>` after the last row.

## Choices
None. Options of `attach()`: `loadMore` (required; may return a promise) and `scroller` (the scrolling box; default the page).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/infinite-scroll.css` and `infinite-scroll.js`, call the detach function (or remove the `attach()` call), and remove the `se-infinite-scroll` classes.

## Reduced motion
New rows appear with no fade.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
