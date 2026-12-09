# Balanced Text

## What it does
Headings break into even lines and paragraphs avoid a lone last word. It costs nothing, so use it on every page.

## Copy
- Copy `style.css` to `src/styles/effects/balanced-text.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/balanced-text.css";`.
- No other file is needed; no package to install.

## Apply
Whole app or one place: put `se-balanced-text` on a wrapper (or `<body>`). Its headings are balanced; in `pretty` or `both` mode its paragraphs are too.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-balanced-text-mode`: `balance` (headings), `pretty` (paragraphs) or `both` (default `balance`; needs CSS style queries)
- `--se-balanced-text-max-width`: widest line length (default `60ch`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/balanced-text.css`, and remove the class `se-balanced-text`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
