# Count-up Animation

## What it does
A number counts up to its final value when it comes into view. Good for key figures on a start page. Screen readers get the final number.

## Copy
- Copy `style.css` to `src/styles/effects/count-up.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/count-up.css";`.
- Copy `behavior.js` to `src/styles/effects/count-up.js` and call `attach()` as shown under Apply.

## Apply
One place: write the figure as `<span class="se-count-up" data-count="1240">1,240</span>`. Then call `attach(section)` on the block that holds the figures.
```js
import { attach } from "./styles/effects/count-up.js";
useEffect(() => attach(statsRef.current), []); // attach returns the cleanup
```

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/count-up.css` and `count-up.js`, remove the `attach()` call, and remove the class `se-count-up`.

## Reduced motion
The final number shows at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
