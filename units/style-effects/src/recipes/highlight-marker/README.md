# Highlight Marker

## What it does
A swipe of the accent colour behind the key words, like a highlighter pen. It draws across once.

## Copy
- Copy `style.css` to `src/styles/effects/highlight-marker.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/highlight-marker.css";`.
- No other file is needed; no package to install.

## Apply
One place: wrap the words in `<mark class="se-highlight-marker">key words</mark>`.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/highlight-marker.css`, and remove the class `se-highlight-marker` with its parts.

## Reduced motion
The highlight shows at once, with no swipe.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
