# Scale Animation

## What it does
A button or card grows a little when pointed at and shrinks when pressed. Add `se-scale--pop` to something that should pop in from smaller.

## Copy
- Copy `style.css` to `src/styles/effects/scale.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scale.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-scale` on the button or card. Put `se-scale--pop` on a block that appears.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-scale-amount`: how much it grows or shrinks (default `6%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/scale.css` and remove the class `se-scale` (and any `se-scale__` classes).

## Reduced motion
No animation. The size still changes the moment the person points or presses; the pop-in is skipped.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
