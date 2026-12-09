# Coyote Time

## What it does
A short grace period that still counts a click or drop a little late or off target. Forgiving where it matters, as in a game when the ground has just ended.

## Copy
- Copy `style.css` to `src/styles/effects/coyote-time.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/coyote-time.css";`.
- Copy `behavior.js` to `src/styles/effects/coyote-time.js`: `import { attach } from "./styles/effects/coyote-time.js";`. Call `attach(document.body)` or any block that holds the buttons (in a `useEffect`; return the detach as its cleanup). Options: `{ grace: 150 }` in ms.

## Apply
- Put `se-coyote-time` on the buttons or drop targets that should be forgiving. The CSS makes the hit area 10px wider (change it with `--se-coyote-time-reach`).
- With `attach(root)`: when such a button turns off (`disabled` or `aria-disabled`), a click within 150 ms still counts. It sends `se-coyote-late` on the button; handle it like a click.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/coyote-time.css` and `coyote-time.js`, remove the `attach()` call, and remove the classes `se-coyote-time` and `se-coyote-time__*` from the markup.

## Reduced motion
No motion: the grace is about time, not movement, so nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
