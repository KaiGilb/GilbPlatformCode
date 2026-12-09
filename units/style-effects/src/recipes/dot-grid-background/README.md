# Dot & Grid Background

## What it does
A faint dot grid behind the page, like dotted paper. Add `se-dot-grid-background--lines` next to the class for thin lines.

## Copy
- Copy `style.css` to `src/styles/effects/dot-grid-background.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/dot-grid-background.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-dot-grid-background` on `<body>`. One place: put it on the block.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-dot-grid-background-spacing`: distance between dots (default `24px`)
- `--se-dot-grid-background-strength`: how dark the dots are (default `22%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/dot-grid-background.css`, and remove the class `se-dot-grid-background`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
