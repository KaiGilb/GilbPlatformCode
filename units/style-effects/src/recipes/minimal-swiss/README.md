# Minimal (Swiss)

## What it does
Flat, square and quiet: thin rules, no shadows, no rounded corners, small capital labels, a 12-column grid helper.
It uses the system sans-serif stack and ships no font; if the app sets its own font, the app's font wins on elements that set one.

## Copy
- Copy `style.css` to `src/styles/effects/minimal-swiss.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/minimal-swiss.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-minimal-swiss` on `<body>`. Import its CSS after the app's own styles. Use `se-minimal-swiss__label` for small capital labels and `se-minimal-swiss__grid` for a 12-column grid.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-minimal-swiss-rule`: weight of the rules (default `1px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/minimal-swiss.css`, and remove the class `se-minimal-swiss`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
