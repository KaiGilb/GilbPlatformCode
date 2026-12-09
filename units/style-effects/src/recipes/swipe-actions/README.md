# Swipe Actions

## What it does
Swiping a list row sideways shows actions, such as delete or archive. It uses native sideways scrolling, so touch, a trackpad and the arrow keys on the focused row all work, with no script. Keep real buttons for people who cannot swipe.

## Copy
- Copy `style.css` to `src/styles/effects/swipe-actions.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/swipe-actions.css";`.
- No other file is needed; no package to install.

## Apply
Each row is `<div class="se-swipe-actions__row" tabindex="0">` holding `se-swipe-actions__content` and `<div class="se-swipe-actions__actions">` with one or two `<button class="se-swipe-actions__action">`. The buttons are real buttons; Tab reaches them and brings them into view.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/swipe-actions.css`, and remove the classes `se-swipe-actions` and `se-swipe-actions__*` from the markup.

## Reduced motion
Smooth scrolling is off; the row jumps.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
