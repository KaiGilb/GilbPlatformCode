# Asymmetric Layout

## What it does
A deliberately off-centre layout: one big block on the left and small blocks that sit off to the right at different depths.

## Copy
- Copy `style.css` to `src/styles/effects/asymmetric.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/asymmetric.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-asymmetric` on the container. Give the big block `se-asymmetric__lead` and each small block `se-asymmetric__side`. On a phone everything stacks.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/asymmetric.css`, and remove the classes `se-asymmetric` and `se-asymmetric__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
