# Autocomplete

## What it does
A list of matches under a field while the person types, to pick from. Saves typing and mistakes. The matching letters are underlined.

## Copy
- Copy `style.css` to `src/styles/effects/autocomplete.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/autocomplete.css";`.
- Copy `behavior.js` to `src/styles/effects/autocomplete.js`: `import { attach } from "./styles/effects/autocomplete.js";`. Call `attach(document.querySelector(".se-autocomplete"), { items })` for each field (in a `useEffect`; return the detach as its cleanup).

## Apply
- Put `se-autocomplete` on a block holding `<input class="se-autocomplete__input" aria-label="...">` and an empty `<ul class="se-autocomplete__list" hidden>`.
- Call `attach(root, { items: ["Monday", "Tuesday"] })` with your own words. Up and Down choose, Enter or a click fills the field, Escape closes. The `se-autocomplete-select` event tells your app what was picked.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/autocomplete.css` and `autocomplete.js`, remove the `attach()` call, and remove the classes `se-autocomplete` and `se-autocomplete__*` from the markup.

## Reduced motion
Nothing here animates.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
