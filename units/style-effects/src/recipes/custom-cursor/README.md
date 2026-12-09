# Custom Cursor

## What it does
The pointer is replaced by a ring that grows over links and buttons. Text fields keep the real pointer.

## Copy
- Copy `style.css` to `src/styles/effects/custom-cursor.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/custom-cursor.css";`.
- Copy `behavior.js` to `src/styles/effects/custom-cursor.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/custom-cursor.js";
useEffect(() => attach(appRef.current), []);
```

## Apply
Whole app: put `se-custom-cursor` on the app's root element.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/custom-cursor.css` and `custom-cursor.js`, call the detach function (or remove the `attach()` call), and remove the `se-custom-cursor` classes.

## Reduced motion
The ring still follows, but it does not ease or grow smoothly.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
