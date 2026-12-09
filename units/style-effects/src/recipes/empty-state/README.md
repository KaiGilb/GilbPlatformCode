# Empty State

## What it does
What a list shows when it has no items: a short line and the one button to add the first. Never a blank page.

## Copy
- Copy `style.css` to `src/styles/effects/empty-state.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/empty-state.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-empty-state` on the block shown instead of an empty list. Inside: `se-empty-state__icon` (an empty div, `aria-hidden="true"`), `se-empty-state__title`, `se-empty-state__text` and ONE `se-empty-state__action` button.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/empty-state.css`, and remove the classes `se-empty-state` and `se-empty-state__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
