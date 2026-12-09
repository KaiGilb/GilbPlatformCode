# Dim Siblings

## What it does
When one item of a list or grid is pointed at or focused, the others step back. It helps the eye pick one card.

## Copy
- Copy `style.css` to `src/styles/effects/dim-siblings-hover.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/dim-siblings-hover.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-dim-siblings-hover` on the list or grid; its direct children are the items.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-dim-siblings-hover-dim`: how much the others fade (default `50%`)
- `--se-dim-siblings-hover-what`: `fade`, `blur` or `mono` (default `fade`). Needs CSS style queries; without them the others fade.

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-dim-siblings-hover` classes.

## Reduced motion
The others change at once, with no easing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
