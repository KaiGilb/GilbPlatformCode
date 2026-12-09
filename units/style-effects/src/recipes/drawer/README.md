# Drawer

## What it does
A panel that slides in from the side for a menu or settings, with the page dimmed behind it.

## Copy
- Copy `style.css` to `src/styles/effects/drawer.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/drawer.css";`.
- Copy `behavior.js` to `src/styles/effects/drawer.js`: `import { attach } from "./styles/effects/drawer.js";`. Call `attach(document.querySelector(".se-drawer"))` once the page is ready (in a `useEffect`; return the detach as its cleanup).

## Apply
- Wrap the opener and the drawer in `se-drawer` (add `se-drawer--right` to slide from the right). Inside: a button with `data-se-open`, a `se-drawer__scrim` div, and `se-drawer__panel` (give it `role="dialog"`, `aria-modal="true"`, `aria-label` and `tabindex="-1"`) with your content and a button that has `data-se-close`.
- Keys: Escape and a click on the dimmed page close it; Tab stays inside while it is open; focus returns to the opener.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/drawer.css` and `drawer.js`, remove the `attach()` call, and remove the classes `se-drawer` and `se-drawer__*` from the markup.

## Reduced motion
The slide and fade stop; the drawer just appears and disappears.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
