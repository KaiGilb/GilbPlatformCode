# Sticky Table Head

## What it does
A long table keeps its header (and, if you choose, its first column) in place while it scrolls, with soft row stripes and a hover row. Use it for long tables.

## Copy
- Copy `style.css` to `src/styles/effects/sticky-table-head.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/sticky-table-head.css";`.
- No other file is needed; no package to install.

## Apply
Wrap one `<table>` (with a `<thead>` and a `<tbody>`) in a block with class `se-sticky-table-head`. The block scrolls, up to `--se-sticky-table-head-max` (default `18rem`) high.

## Choices
Set these custom properties on the wrapper, or on a parent; each has a default in the CSS. The non-default options need style queries (Chrome, Edge, Safari 18 and later); other browsers keep the default.
- `--se-sticky-table-head-stripes`: `none`, `soft` or `strong` (default `soft`)
- `--se-sticky-table-head-pin`: `header`, or `both` for the header and the first column (default `header`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/sticky-table-head.css`, and remove the class `se-sticky-table-head`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
