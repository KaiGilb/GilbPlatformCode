# Press Squish

## What it does
Buttons shrink a little while pressed and spring back, so a tap feels real.

## Copy
- Copy `style.css` to `src/styles/effects/press-squish.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/press-squish.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-press-squish` on `<body>`; every button squishes. One place: put it on the toolbar or block.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-press-squish-depth`: how much it shrinks (default `4%`)
- `--se-press-squish-feel`: `soft` or `snappy` (default `soft`). Needs CSS style queries; without them it is soft.

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-press-squish` classes.

## Reduced motion
The button does not shrink.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
