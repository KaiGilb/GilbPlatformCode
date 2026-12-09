# Floating Blobs

## What it does
Big, soft, blurred colour shapes drift slowly behind a block. Use it for calm sign-in pages and landing heroes.

## Copy
- Copy `style.css` to `src/styles/effects/blob-float.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/blob-float.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-blob-float` on `<body>`. One place: put it on the block (a hero, a sign-in page). Its content sits above the blobs.

## Choices
Set these custom properties on the same element, or on a parent; each has a default in the CSS.
- `--se-blob-float-count`: number of blobs, 2 to 5 (default `3`). Other values than 3 need style queries (Chrome, Edge, Safari 18 and later); other browsers show 3.
- `--se-blob-float-speed`: time of one drift (default `30s`)
- `--se-blob-float-tint`: blob colour (default `#3b5bdb`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/blob-float.css`, and remove the class `se-blob-float`.

## Reduced motion
The blobs stand still, in their first position.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
