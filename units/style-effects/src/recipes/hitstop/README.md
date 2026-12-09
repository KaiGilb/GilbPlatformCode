# Hitstop

## What it does
When a button is clicked, running animations on the page freeze for about a tenth of a second and the button gets a small press. It is a trick from games that gives weight to a big action.

## Copy
- Copy `style.css` to `src/styles/effects/hitstop.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/hitstop.css";`.
- Also copy `behavior.js` to `src/styles/effects/hitstop.js` and import it where the block is: `import { attach } from "./styles/effects/hitstop.js";`. Then call `attach(blockElement, { ms: 100 })` (the options are optional: `ms` 30 to 250, `selector` for the buttons). Keep the returned function and call it on cleanup. In React: `useEffect(() => attach(ref.current), [])`.

## Apply
One place: put `se-hitstop` on the block that holds the buttons and the animations that should freeze. Use it for one big action, not for every click.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/hitstop.css` and `hitstop.js`, remove the `attach()` call and remove the class `se-hitstop` (and any `se-hitstop__` classes).

## Reduced motion
`attach()` does nothing; there is no freeze and no press.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
