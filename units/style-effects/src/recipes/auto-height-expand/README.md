# Auto Height Expand

## What it does
A panel opens to its real height, smoothly, with no pixel guess. Good for details, FAQs and filters. Browsers without `interpolate-size` open it at once.

## Copy
- Copy `style.css` to `src/styles/effects/auto-height-expand.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/auto-height-expand.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-auto-height-expand` on a `<details>` element.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-auto-height-expand-duration`: how long it takes (default `300ms`)
- `--se-auto-height-expand-easing`: `ease` or `spring` (default `ease`; needs CSS style queries)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/auto-height-expand.css`, and remove the class `se-auto-height-expand`.

## Reduced motion
The panel opens and closes at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
