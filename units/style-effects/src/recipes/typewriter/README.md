# Typewriter Effect

## What it does
Text appears one letter at a time, with a blinking cursor. Good for a short line in a hero or a chat reply. Screen readers get the whole line at once.

## Copy
- Copy `style.css` to `src/styles/effects/typewriter.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/typewriter.css";`.
- Copy `behavior.js` to `src/styles/effects/typewriter.js` and call `attach()` as shown under Apply.

## Apply
One place: put `se-typewriter` on the element that holds the text. Then call `attach(element)`.
```js
import { attach } from "./styles/effects/typewriter.js";
useEffect(() => attach(lineRef.current), []); // attach returns the cleanup
```

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-typewriter-speed`: time per letter (default `50ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/typewriter.css` and `typewriter.js`, remove the `attach()` call, and remove the class `se-typewriter`.

## Reduced motion
The full text shows at once and the cursor does not blink.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
