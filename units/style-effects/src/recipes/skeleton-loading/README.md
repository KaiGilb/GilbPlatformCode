# Skeleton Loading

## What it does
Grey shapes in the form of the coming content while it loads. Calmer than a spinner and keeps the layout still.

## Copy
- Copy `style.css` to `src/styles/effects/skeleton-loading.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/skeleton-loading.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-skeleton-loading` and `aria-busy="true"` on the block while it loads. Inside use `se-skeleton-loading__line` (add `--short` for a short one), `se-skeleton-loading__block` and `se-skeleton-loading__circle` in the shape of the real content. Replace the block when the data arrives.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/skeleton-loading.css`, and remove the classes `se-skeleton-loading` and `se-skeleton-loading__*` from the markup.

## Reduced motion
The shimmer stops; the shapes stay plain grey.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
