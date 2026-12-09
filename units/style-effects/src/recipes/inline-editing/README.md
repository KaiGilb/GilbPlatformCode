# Inline Editing

## What it does
Click a text to change it right there, with no extra page or dialog. Enter saves, Escape cancels, leaving the field saves.

## Copy
- Copy `style.css` to `src/styles/effects/inline-editing.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/inline-editing.css";`.
- Copy `behavior.js` to `src/styles/effects/inline-editing.js`: `import { attach } from "./styles/effects/inline-editing.js";`. Call `attach(document.querySelector(".se-inline-editing"))` for each one (in a `useEffect`; return the detach as its cleanup).

## Apply
- Put `se-inline-editing` on an inline block holding `<span class="se-inline-editing__text">Project name</span>` and `<input class="se-inline-editing__input" aria-label="Name" hidden>`. Listen for `se-inline-save` on the block to store `event.detail.value`.
- Keys: Enter or F2 on the text starts editing.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/inline-editing.css` and `inline-editing.js`, remove the `attach()` call, and remove the classes `se-inline-editing` and `se-inline-editing__*` from the markup.

## Reduced motion
Nothing here animates.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
