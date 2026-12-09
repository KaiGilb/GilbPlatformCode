# Floating Action Button

## What it does
A round button fixed in a corner for the main action, such as add or compose. One per screen.

## Copy
- Copy `style.css` to `src/styles/effects/floating-action-button.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/floating-action-button.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-floating-action-button` on ONE `<button>` and give it an `aria-label` (for example "Add task"). It sits at the bottom right and respects the phone's safe area.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/floating-action-button.css`, and remove the classes `se-floating-action-button` and `se-floating-action-button__*` from the markup.

## Reduced motion
The hover grow stops.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
