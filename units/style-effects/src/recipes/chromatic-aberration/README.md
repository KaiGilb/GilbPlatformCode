# Chromatic Aberration

## What it does
A faint coloured fringe on each side of a headline, or a picture, like a lens. A strong effect; use it on one headline.

## Copy
- Copy `style.css` to `src/styles/effects/chromatic-aberration.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/chromatic-aberration.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-chromatic-aberration` on the headline. For a picture, put it on the `div` or `figure` around it.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/chromatic-aberration.css`, and remove the class `se-chromatic-aberration`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
