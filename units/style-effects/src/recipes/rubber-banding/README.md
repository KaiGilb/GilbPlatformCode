# Rubber Banding

## What it does
Content stretches a little past its edge when pulled and snaps back. Tells the person they have reached the end.

## Copy
- Copy `style.css` to `src/styles/effects/rubber-banding.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/rubber-banding.css";`.
- Copy `behavior.js` to `src/styles/effects/rubber-banding.js`: `import { attach } from "./styles/effects/rubber-banding.js";`. Call `attach(container)` (in a `useEffect`; return the detach as its cleanup). Options: `{ max: 60 }` in px.

## Apply
Put `se-rubber-banding` on the scrolling container (it needs a fixed height and `overflow-y: auto`, already set) and put all its content in ONE `<div class="se-rubber-banding__inner">`.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/rubber-banding.css` and `rubber-banding.js`, remove the `attach()` call, and remove the classes `se-rubber-banding` and `se-rubber-banding__*` from the markup.

## Reduced motion
No stretch at all: the script does nothing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
