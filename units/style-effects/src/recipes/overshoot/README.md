# Overshoot

## What it does
Dialogs, popovers and anything with `se-overshoot__pop` pop in a little too big, then come back to size. A lively touch for pop-ups.

## Copy
- Copy `style.css` to `src/styles/effects/overshoot.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/overshoot.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-overshoot` on `<body>`; every open `<dialog>` and popover pops. Put `se-overshoot__pop` on any other block that should pop when it appears.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-overshoot-amount`: how far past its size it goes (default `12%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/overshoot.css` and remove the class `se-overshoot` (and any `se-overshoot__` classes).

## Reduced motion
No pop. The block simply appears.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
