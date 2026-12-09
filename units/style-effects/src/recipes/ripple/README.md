# Ripple Effect

## What it does
A wave spreads from the point of a click or tap and fades. It confirms the press.

## Copy
- Copy `style.css` to `src/styles/effects/ripple.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/ripple.css";`.
- Copy `behavior.js` to `src/styles/effects/ripple.js`. Call it once in the component that holds the area, and detach on cleanup:
```js
import { attach } from "./styles/effects/ripple.js";
useEffect(() => attach(document.body), []);
```

## Apply
Whole app or one place: put `se-ripple` on each button or card. `attach()` goes on the app's root element.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/ripple.css` and `ripple.js`, call the detach function (or remove the `attach()` call), and remove the `se-ripple` classes.

## Reduced motion
No wave; `attach()` does nothing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
