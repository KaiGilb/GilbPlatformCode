# Pull Quote

## What it does
A key line is set large, with a short rule or a quote mark above it, between or beside paragraphs. Good for breaking up long text.

## Copy
- Copy `style.css` to `src/styles/effects/pull-quote.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/pull-quote.css";`.
- No other file is needed; no package to install.

## Apply
One place: `<figure class="se-pull-quote"><blockquote class="se-pull-quote__text">The key line.</blockquote></figure>`.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-pull-quote-mark`: `rule`, `quote` or `none` (default `rule`; needs CSS style queries)
- `--se-pull-quote-align`: `left`, `centre` or `hang` (sticks out into the margin) (default `left`; needs CSS style queries)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/pull-quote.css`, and remove the class `se-pull-quote` and `se-pull-quote__text`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
