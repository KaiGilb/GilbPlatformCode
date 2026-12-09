# Toast Notifications

## What it does
Short messages that appear in a corner and leave by themselves, such as Saved. One look for the whole app. A toast waits while the pointer or focus is on it, and has a Dismiss button.

## Copy
- Copy `style.css` to `src/styles/effects/toast-notifications.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/toast-notifications.css";`.
- Copy `behavior.js` to `src/styles/effects/toast-notifications.js`: `import { attach } from "./styles/effects/toast-notifications.js";`. Call `attach(document.querySelector(".se-toast-notifications"))` once at start (in `src/main.tsx` or a `useEffect`; keep the detach as its cleanup).

## Apply
- Whole app: add one `<div class="se-toast-notifications">` near the end of `<body>` and call `attach()` on it (options: `{ duration: 4000 }` in ms).
- To show a toast from anywhere: `region.dispatchEvent(new CustomEvent("se-toast", { detail: { message: "Saved" } }))`. The region is a polite live region, so screen readers read it.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/toast-notifications.css` and `toast-notifications.js`, remove the `attach()` call, and remove the classes `se-toast-notifications` and `se-toast-notifications__*` from the markup.

## Reduced motion
Toasts appear and leave with no slide or fade.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
