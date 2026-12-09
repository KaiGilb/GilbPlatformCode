# Easing

## What it does
One speed curve and one base duration for the whole app, so every movement starts and stops gently.
It sets `--se-ease` and `--se-duration`; buttons, links, fields and `se-easing__item` use them already.

## Copy
- Copy `style.css` to `src/styles/effects/easing.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/easing.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-easing` on `<body>`. In your own transitions write `transition: transform var(--se-duration) var(--se-ease);`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-easing-curve`: `standard`, `gentle` or `snappy` (default `standard`). Needs CSS style queries; without them the curve stays `standard`.
- `--se-easing-speed`: base duration (default `220ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/easing.css` and remove the class `se-easing` (and any `se-easing__` classes).

## Reduced motion
Transitions on those elements take 1 ms, so changes are instant.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
