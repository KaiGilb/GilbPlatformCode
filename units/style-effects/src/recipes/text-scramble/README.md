# Text Scramble

## What it does
Random letters settle into the real words, left to right, like a code being cracked. Suits tech and game themes. Screen readers get the real text at once.

## Copy
- Copy `style.css` to `src/styles/effects/text-scramble.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/text-scramble.css";`.
- Copy `behavior.js` to `src/styles/effects/text-scramble.js` and call `attach()` as shown under Apply.

## Apply
One place: put `se-text-scramble` on the headline or line. Then call `attach(element)`.
```js
import { attach } from "./styles/effects/text-scramble.js";
useEffect(() => attach(titleRef.current), []); // attach returns the cleanup
```

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/text-scramble.css` and `text-scramble.js`, remove the `attach()` call, and remove the class `se-text-scramble`.

## Reduced motion
The real text shows at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
