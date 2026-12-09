# Optimistic UI

## What it does
Shows the result at once and sends it to the server in the background. If it fails, it puts things back and says so.

## Copy
- Copy `style.css` to `src/styles/effects/optimistic-ui.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/optimistic-ui.css";`.
- No other file is needed; no package to install.

## Apply
- Put `se-optimistic-ui` on a list. Each `<li class="se-optimistic-ui__item" data-state="pending">` shows a new item at once. Set `data-state="saved"` when the server answers, or `data-state="failed"` with a `<button class="se-optimistic-ui__note">Not saved. Retry</button>`. Never leave an item pending for ever.
- Your code does the real work: update the list first, then send, then undo the change if it fails.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/optimistic-ui.css`, and remove the classes `se-optimistic-ui` and `se-optimistic-ui__*` from the markup.

## Reduced motion
The fade stops; states change at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
