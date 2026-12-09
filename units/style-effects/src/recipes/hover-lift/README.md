# Hover Lift

## What it does
A card rises a little and its shadow grows when the pointer is over it or it has the keyboard focus. It says: this is clickable.

## Copy
- Copy `style.css` to `src/styles/effects/hover-lift.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/hover-lift.css";`.
- No other file is needed; no package to install.

## Apply
Whole app or one place: put `se-hover-lift` on the card (on `<body>` is not needed; put it on each card).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-hover-lift-lift`: how far it rises (default `4px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/hover-lift.css`, and remove the `se-hover-lift` classes.

## Reduced motion
The card does not rise; the shadow still grows, with no easing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
