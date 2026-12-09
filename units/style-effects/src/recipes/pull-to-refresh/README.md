# Pull to Refresh

## What it does
Pulling a list down past its top reloads it, as on a phone. A spinner shows the pull and the load; the pull has a limit.

## Copy
- Copy `style.css` to `src/styles/effects/pull-to-refresh.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/pull-to-refresh.css";`.
- Copy `behavior.js` to `src/styles/effects/pull-to-refresh.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/pull-to-refresh.js";
useEffect(() => attach(listRef.current, { onRefresh: () => reload(), limit: 64 }), []);
```

## Apply
One place: put `se-pull-to-refresh` on the scrolling list (give it a height), `se-pull-to-refresh__body` around its content, and an empty `<span class="se-pull-to-refresh__spinner"></span>` before it.

## Choices
None. Options of `attach()`: `onRefresh` (may return a promise) and `limit` (px of pull, default 64).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/pull-to-refresh.css` and `pull-to-refresh.js`, call the detach function (or remove the `attach()` call), and remove the `se-pull-to-refresh` classes.

## Reduced motion
The list does not ease back and the spinner does not spin; the refresh still works.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
