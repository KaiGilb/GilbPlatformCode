# Link Underline Grow

## What it does
A line grows under a link from one side when the pointer or the keyboard focus lands on it. Use it for navigation and links in text.

## Copy
- Copy `style.css` to `src/styles/effects/link-underline-grow.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/link-underline-grow.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-link-underline-grow` on each link (`<a>`).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-link-underline-grow-from`: where the line starts, `left`, `center` or `right` (default `left`)
- `--se-link-underline-grow-thickness`: line thickness (default `2px`)
- `--se-link-underline-grow-line`: line colour (default `#3b5bdb`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-link-underline-grow` classes.

## Reduced motion
The line shows at once, with no growing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
