# Specular Highlight

## What it does
A thin bright edge and a glint across the top of a surface, as if light hits a polished object. Suits buttons, badges and chips.

## Copy
- Copy `style.css` to `src/styles/effects/specular-highlight.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/specular-highlight.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-specular-highlight` on the button or badge. Set its own background colour as usual.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/specular-highlight.css`, and remove the class `se-specular-highlight`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
