# Icon Morph Toggle

## What it does
A menu icon bends into a close icon when pressed. Also plus to minus and play to pause. Good for menus, accordions and media toggles.

## Copy
- Copy `style.css` to `src/styles/effects/icon-morph-toggle.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/icon-morph-toggle.css";`.
- No other file is needed; no package to install.

## Apply
One place: a `<button class="se-icon-morph-toggle" aria-pressed="false" aria-label="Menu">` holding `<span class="se-icon-morph-toggle__icon"><i class="se-icon-morph-toggle__a"></i><i class="se-icon-morph-toggle__b"></i><i class="se-icon-morph-toggle__c"></i></span>`. Set `aria-pressed` (or `aria-expanded`) to `"true"` for the second form.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-icon-morph-toggle-icon`: `menu-close`, `plus-minus` or `play-pause` (default `menu-close`; needs CSS style queries)
- `--se-icon-morph-toggle-duration`: how long the morph takes (default `250ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/icon-morph-toggle.css`, and remove the class `se-icon-morph-toggle` and its `se-icon-morph-toggle__` parts.

## Reduced motion
The icon swaps at once, with no bending.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
