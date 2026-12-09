# App Shell

## What it does
A side menu, a top bar and a scrolling content area. When the box gets narrow the menu folds into icons or hides behind a menu button.

## Copy
- Copy `style.css` to `src/styles/effects/app-shell-sidebar.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/app-shell-sidebar.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-app-shell-sidebar` on the app's outer box; inside: `__top` (with a `__toggle` checkbox and its label), `__body` holding `__side` and `__main`. The box measures itself, so it works in a page of any size.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-app-shell-sidebar-sidebar`: menu width (default `240px`)
- `--se-app-shell-sidebar-side`: `left` or `right` (default `left`)
- `--se-app-shell-sidebar-collapse`: `icons` or `hidden` (default `icons`). Needs CSS style queries; without them it folds to icons.
- `--se-app-shell-sidebar-fold-at`: the box width where it folds (default `32rem`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-app-shell-sidebar` classes.

## Reduced motion
The menu slides at once, with no easing.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
