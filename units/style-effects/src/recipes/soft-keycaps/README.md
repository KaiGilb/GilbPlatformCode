# Soft Keycaps

## What it does
Buttons look like keys you can press: a lit top and a dark edge below. They dip when pressed. Good for tools where the buttons are the main thing.

## Copy
- Copy `style.css` to `src/styles/effects/soft-keycaps.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/soft-keycaps.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-soft-keycaps` on each button. A button with `aria-pressed="true"` stays pressed down.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-soft-keycaps-depth`: height of the key edge (default `5px`)
- `--se-soft-keycaps-key`: the key colour (default `#3b5bdb`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/soft-keycaps.css`, and remove the class `se-soft-keycaps`.

## Reduced motion
The key still dips, but without the short slide.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
