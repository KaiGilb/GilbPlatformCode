# Focus Ring

## What it does
A clear outline on the item the keyboard is on, the same for every control. Needed for access.

## Copy
- Copy `style.css` to `src/styles/effects/focus-ring.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/focus-ring.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-focus-ring` on `<body>`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-focus-ring-width`: outline width (default `2px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/focus-ring.css`, and remove the `se-focus-ring` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
