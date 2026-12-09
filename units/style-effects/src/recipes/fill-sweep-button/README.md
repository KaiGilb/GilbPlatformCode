# Fill Sweep Button

## What it does
A colour sweeps into a button from one edge on hover and focus, and the text turns to the on-accent colour. Use it for ghost buttons and calls to action.

## Copy
- Copy `style.css` to `src/styles/effects/fill-sweep-button.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/fill-sweep-button.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-fill-sweep-button` on the `<button>` or link. Set the choices on the button itself, or on a parent.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-fill-sweep-button-direction`: `left`, `bottom` or `diagonal` (default `left`). Needs CSS style queries; without them it sweeps from the left.
- `--se-fill-sweep-button-fill`: the fill colour (default `#3b5bdb`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-fill-sweep-button` classes.

## Reduced motion
The fill appears at once, with no sweep.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
