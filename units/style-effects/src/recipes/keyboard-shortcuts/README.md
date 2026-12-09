# Keyboard Shortcuts

## What it does
Single keys for common actions, with a help sheet that lists them. Press the question mark to see all. Shortcuts stay off while the person types in a field.

## Copy
- Copy `style.css` to `src/styles/effects/keyboard-shortcuts.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/keyboard-shortcuts.css";`.
- Copy `behavior.js` to `src/styles/effects/keyboard-shortcuts.js`: `import { attach } from "./styles/effects/keyboard-shortcuts.js";`. Call `attach(document.querySelector(".se-keyboard-shortcuts"))` once at start (in a `useEffect`; return the detach as its cleanup).

## Apply
- Whole app: give each button or link its key, for example `<button data-se-key="n">New task</button>` (pressing the key clicks it). Add one `<div class="se-keyboard-shortcuts" aria-label="Keyboard shortcuts"><h2 class="se-keyboard-shortcuts__title">Keyboard shortcuts</h2><ul class="se-keyboard-shortcuts__list"></ul></div>` near the end of `<body>`; the script fills the list from the keys on the page.
- Keys: `?` opens or closes the sheet, Escape closes it. Do not use a key that the browser or a screen reader needs; keep to single letters.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/keyboard-shortcuts.css` and `keyboard-shortcuts.js`, remove the `attach()` call, and remove the classes `se-keyboard-shortcuts` and `se-keyboard-shortcuts__*` from the markup.

## Reduced motion
The sheet has no animation to stop.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
