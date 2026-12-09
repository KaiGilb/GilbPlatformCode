# Segmented Control

## What it does
A row of two to four options in one pill, with a highlight that slides to the chosen one.

## Copy
- Copy `style.css` to `src/styles/effects/segmented-control.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/segmented-control.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-segmented-control` and `role="radiogroup"` on the group. Each option: `<label><input type="radio" name="x"><span>Day</span></label>`. Arrow keys move between options, as radios do.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-segmented-control-shape`: the corner radius, `999px` (pill) or `8px` (default `999px`)
- `--se-segmented-control-duration`: slide time (default `200ms`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-segmented-control` classes.

## Reduced motion
The highlight jumps, with no slide.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
