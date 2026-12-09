# Timeline Rail

## What it does
Events sit along a vertical line with dots and dates. Use it for history, order status and changelogs.

## Copy
- Copy `style.css` to `src/styles/effects/timeline-rail.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/timeline-rail.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-timeline-rail` on an `<ol>`. Each `<li>` holds a `<time>` with the date and then the text of the event. The first item is the newest and gets a filled dot.

## Choices
Set these custom properties on the same element, or on a parent; each has a default in the CSS.
- `--se-timeline-rail-side`: `left` (all events right of the line) or `alternate` (left and right in turn) (default `left`). `alternate` needs style queries (Chrome, Edge, Safari 18 and later); other browsers keep `left`.
- `--se-timeline-rail-line`: colour of the line and dots (default `#8a8f98`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/timeline-rail.css`, and remove the class `se-timeline-rail`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
