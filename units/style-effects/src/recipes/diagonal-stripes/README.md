# Diagonal Stripes

## What it does
Soft diagonal stripes behind a block. Use it for banners, draft marks and busy states.

## Copy
- Copy `style.css` to `src/styles/effects/diagonal-stripes.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/diagonal-stripes.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-diagonal-stripes` on `<body>`. One place: put it on the block (a banner, a card, a "draft" panel). The stripes lie over the block's own background colour.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-diagonal-stripes-angle`: direction of the stripes (default `45deg`)
- `--se-diagonal-stripes-width`: width of one stripe and of the gap (default `10px`)
- `--se-diagonal-stripes-stripe`: stripe colour, shown soft (default: the app's `--accent`, or `#3b5bdb`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/diagonal-stripes.css`, and remove the class `se-diagonal-stripes`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
