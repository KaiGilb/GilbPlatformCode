# Mesh Gradient

## What it does
A background of four soft colour blobs that blend into each other, made from `--accent`. Surfaces on it are a little see-through.
Where the browser supports relative colours, the blobs take neighbouring hues of the accent; elsewhere they are shades of it.

## Copy
- Copy `style.css` to `src/styles/effects/mesh-gradient.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/mesh-gradient.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-mesh-gradient` on `<body>`. One place: put it on the block.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-mesh-gradient-strength`: how strong the colour is (default `35%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/mesh-gradient.css`, and remove the class `se-mesh-gradient`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
