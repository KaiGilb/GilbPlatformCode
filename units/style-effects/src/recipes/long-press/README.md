# Long Press

## What it does
Holding a button for a moment starts the action, with a ring that fills. Guards against slips such as delete. Works with a finger, a mouse and the Space or Enter key.

## Copy
- Copy `style.css` to `src/styles/effects/long-press.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/long-press.css";`.
- Copy `behavior.js` to `src/styles/effects/long-press.js`: `import { attach } from "./styles/effects/long-press.js";`. Call `attach(button)` for each button (in a `useEffect`; return the detach as its cleanup).

## Apply
Put `se-long-press` on a `<button>` with a clear label such as "Hold to delete". Listen for the `se-long-press` event for the action. Tell people how it works in the label; do not rely on the ring alone.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-long-press-hold`: how long to hold (default `700ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/long-press.css` and `long-press.js`, remove the `attach()` call, and remove the classes `se-long-press` and `se-long-press__*` from the markup.

## Reduced motion
The ring does not sweep; a steady ring shows while held. The hold time is unchanged.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
