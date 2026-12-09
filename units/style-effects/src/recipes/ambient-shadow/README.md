# Ambient Shadow

## What it does
One wide, faint shadow with no clear direction, as if under room light. Quiet depth for cards.

## Copy
- Copy `style.css` to `src/styles/effects/ambient-shadow.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/ambient-shadow.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-ambient-shadow` on `<body>`; every `.card`, `.panel` or `[data-surface]` gets it. One place: put it on the element.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-ambient-shadow-spread`: how wide the shadow spreads (default `24px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/ambient-shadow.css`, and remove the class `se-ambient-shadow`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
