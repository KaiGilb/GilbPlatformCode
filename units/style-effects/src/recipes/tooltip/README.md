# Tooltip

## What it does
A small label shows what an icon or button does, on hover and on keyboard focus.

## Copy
- Copy `style.css` to `src/styles/effects/tooltip.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/tooltip.css";`.
- No other file is needed; no package to install.

## Apply
One place: wrap the control in `se-tooltip`, and add the label as `se-tooltip__tip` with `role="tooltip"`. Point the control's `aria-describedby` at the label's `id`.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/tooltip.css`, and remove the `se-tooltip` classes.

## Reduced motion
The label shows with no slide or fade.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
