# Glitch Effect

## What it does
A title that splits into two coloured slices for a moment now and then, like a broken screen. The slices are decoration.

## Copy
- Copy `style.css` to `src/styles/effects/glitch.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/glitch.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-glitch` on the title and repeat its words in `data-text`: `<h2 class="se-glitch" data-text="Plan your week">Plan your week</h2>`.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/glitch.css`, and remove the class `se-glitch`.

## Reduced motion
The slices never show; the title stays plain.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
