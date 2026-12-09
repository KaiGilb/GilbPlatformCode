# Inner Shadow

## What it does
A shadow inside the edge, so a field or well looks pushed into the page. A pressed button goes one step deeper.

## Copy
- Copy `style.css` to `src/styles/effects/inner-shadow.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/inner-shadow.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-inner-shadow` on the input, well or button. A button shows the deeper look while pressed (`:active` or `aria-pressed="true"`).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/inner-shadow.css`, and remove the class `se-inner-shadow`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
