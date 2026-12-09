# Tabs

## What it does
A row of labels that switches between panels in the same place. Good for a few related views.

## Copy
- Copy `style.css` to `src/styles/effects/tabs.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/tabs.css";`.
- Copy `behavior.js` to `src/styles/effects/tabs.js`: `import { attach } from "./styles/effects/tabs.js";`. Call `attach(document.querySelector(".se-tabs"))` for each tabs block (in a `useEffect`; return the detach as its cleanup).

## Apply
- Put `se-tabs` on the block. Inside: a `<div role="tablist">` of `<button role="tab" id="t1" aria-controls="p1">` and, after it, one `<div role="tabpanel" id="p1" aria-labelledby="t1">` per tab. Mark the first tab `aria-selected="true"`; the script does the rest.
- Keys: Left and Right move between tabs, Home and End jump to the first and last. Only the chosen tab is in the Tab order.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/tabs.css` and `tabs.js`, remove the `attach()` call, and remove the classes `se-tabs` and `se-tabs__*` from the markup.

## Reduced motion
Nothing moves in this recipe, so nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
