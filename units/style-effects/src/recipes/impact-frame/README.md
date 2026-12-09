# Impact Frame

## What it does
One very short flash of strong contrast (ink, then paper) when something big lands, such as a finished task. It flashes at most once a second.

## Copy
- Copy `style.css` to `src/styles/effects/impact-frame.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/impact-frame.css";`.
- Also copy `behavior.js` to `src/styles/effects/impact-frame.js` and import it where the block is: `import { attach } from "./styles/effects/impact-frame.js";`. Then call `attach(blockElement)` (optional `{ selector }`, default `[data-se-impact]`). Keep the returned function and call it on cleanup. In React: `useEffect(() => attach(ref.current), [])`. Your code can also call `el.dispatchEvent(new Event("se-impact"))` on the block.

## Apply
One place: put `se-impact-frame` on the block that should flash, or on `<body>`. Mark the trigger button `data-se-impact`. Use it rarely: it is a strong effect.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/impact-frame.css` and `impact-frame.js`, remove the `attach()` call and remove the class `se-impact-frame` (and any `se-impact-frame__` classes).

## Reduced motion
`attach()` does nothing; there is no flash.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
