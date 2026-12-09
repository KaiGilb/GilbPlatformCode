# Gradient Text

## What it does
Headline letters filled with a gradient of the accent colour. Keep it to a word or two, and keep it readable.

## Copy
- Copy `style.css` to `src/styles/effects/gradient-text.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/gradient-text.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-gradient-text` on the word or heading. Where the browser cannot clip a background to text, the plain accent colour shows.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/gradient-text.css`, and remove the class `se-gradient-text`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
