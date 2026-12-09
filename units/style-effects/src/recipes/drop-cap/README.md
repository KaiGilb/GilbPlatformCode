# Drop Cap

## What it does
The first letter of an article is large and sits over two to four lines. Good for stories and long reads.

## Copy
- Copy `style.css` to `src/styles/effects/drop-cap.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/drop-cap.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-drop-cap` on the first paragraph of the article. Browsers without `initial-letter` float a large letter instead.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-drop-cap-lines`: how many lines tall (default `3`)
- `--se-drop-cap-style`: `serif` (Georgia letter), `bold` (heavy sans letter) or `colour` (heavy sans letter in the letter colour); default `serif`; needs CSS style queries
- `--se-drop-cap-letter`: the letter colour in the `colour` style (default `#3b5bdb`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/drop-cap.css`, and remove the class `se-drop-cap`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
