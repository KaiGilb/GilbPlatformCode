# Neobrutalism

## What it does
Thick ink borders and hard offset shadows on flat colour. Buttons shift toward their shadow on hover and press flat.

## Copy
- Copy `style.css` to `src/styles/effects/neobrutalism.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/neobrutalism.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-neobrutalism` on `<body>`; every `.card`, `.panel`, `[data-surface]` and button gets the look. One place: put it on the element.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-neobrutalism-offset`: shadow offset (default `6px`)
- `--se-neobrutalism-border`: border width (default `3px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/neobrutalism.css`, and remove the class `se-neobrutalism`.

## Reduced motion
The hover shift and the transitions stop. The pressed state still shows, without moving. Keep the `prefers-reduced-motion` rule in the file.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
