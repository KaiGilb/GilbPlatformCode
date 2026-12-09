# Text Stroke

## What it does
Large letters drawn as an outline with no fill. Use it from about 48 px up; small outline text is hard to read.

## Copy
- Copy `style.css` to `src/styles/effects/text-stroke.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/text-stroke.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-text-stroke` on the big word. Where the browser cannot outline text, it shows as a plain accent colour.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-text-stroke-width`: line width (default `2px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/text-stroke.css`, and remove the class `se-text-stroke`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
