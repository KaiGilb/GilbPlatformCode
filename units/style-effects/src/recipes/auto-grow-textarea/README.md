# Auto-grow Textarea

## What it does
A text box grows with its text, up to a set height, then scrolls. Use it for chat, comments and notes.

## Copy
- Copy `style.css` to `src/styles/effects/auto-grow-textarea.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/auto-grow-textarea.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-auto-grow-textarea` on the `<textarea>`. Chrome, Edge and Safari grow it by themselves (`field-sizing`); in other browsers it keeps its size and the person can drag the corner.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-auto-grow-textarea-max-height`: the tallest it grows (default `240px`)
- `--se-auto-grow-textarea-min-lines`: lines shown when empty (default `2`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-auto-grow-textarea` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
