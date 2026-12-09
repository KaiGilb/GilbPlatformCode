# Command Palette

## What it does
A search box opened with Ctrl or Cmd and K that finds any page or action by typing. Fast for people who know the app.

## Copy
- Copy `style.css` to `src/styles/effects/command-palette.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/command-palette.css";`.
- Copy `behavior.js` to `src/styles/effects/command-palette.js`: `import { attach } from "./styles/effects/command-palette.js";`. Call `attach(document.querySelector(".se-command-palette"))` once at start (in a `useEffect`; return the detach as its cleanup).

## Apply
- Whole app: add one `se-command-palette` block near the end of `<body>`. Inside: `se-command-palette__scrim`, and `se-command-palette__panel` (`role="dialog"`, `aria-modal="true"`, `aria-label`) holding an `<input class="se-command-palette__input" aria-label="Search commands">` and a `<ul class="se-command-palette__list">` of `<li class="se-command-palette__item">`; clicking an item runs its action (use a real handler or a link inside it).
- Keys: Ctrl or Cmd and K opens it; type to filter; Up and Down choose; Enter runs; Escape closes and returns focus. A button with `data-se-open` also opens it, for people without a keyboard.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/command-palette.css` and `command-palette.js`, remove the `attach()` call, and remove the classes `se-command-palette` and `se-command-palette__*` from the markup.

## Reduced motion
The fade stops; the palette just appears.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
