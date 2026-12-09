# Kinetic Typography

## What it does
The words of a headline hop, stretch and settle one after another, in a loop. Use it on one headline.

## Copy
- Copy `style.css` to `src/styles/effects/kinetic.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/kinetic.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-kinetic` on the headline and wrap each word: `<span class="se-kinetic__word" style="--i: 0">Plan</span>` (`--i` is 0, 1, 2 and so on).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/kinetic.css`, and remove the class `se-kinetic` with its parts.

## Reduced motion
The words stop moving and read as plain text.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
