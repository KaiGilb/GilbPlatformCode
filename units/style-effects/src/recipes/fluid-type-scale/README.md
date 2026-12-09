# Fluid Type Scale

## What it does
Body text and headings that grow smoothly with the screen width, in one steady scale. Each step is the one before times the ratio.

## Copy
- Copy `style.css` to `src/styles/effects/fluid-type-scale.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/fluid-type-scale.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-fluid-type-scale` on `<body>`. It sizes the text, `h1` to `h4` and `small`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-fluid-type-scale-ratio`: how much each step grows, 1.2 to 1.333 (default `1.25`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/fluid-type-scale.css`, and remove the class `se-fluid-type-scale`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
