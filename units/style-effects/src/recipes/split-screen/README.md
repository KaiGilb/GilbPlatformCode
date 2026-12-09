# Split Screen

## What it does
The screen divides into two halves, such as a picture panel and a form. It stacks on a phone.

## Copy
- Copy `style.css` to `src/styles/effects/split-screen.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/split-screen.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-split-screen` on the container with two children: `se-split-screen__media` (the accent panel) and `se-split-screen__main` (the form or text).

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/split-screen.css`, and remove the classes `se-split-screen` and `se-split-screen__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
