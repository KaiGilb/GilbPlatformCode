---
unit: style-app-files
kind: added
audience: developer
breaking: false
action: none
pr: 388
---
New dev-only place picker, `stylePlacePicker()` from the `/vite` subpath, and `styleAppFonts()` now includes it (turn it off with `styleAppFonts({ placePicker: false })`). In the running app a "Pick a place" button (or Alt+Shift+P) lets you point at a spot and copies one `gs-place v1` line (page, nearest heading, element, `src` file:line, short CSS path) for the Style Studio's "Where in your app?". A dev-only JSX transform stamps `data-gs-src` on the app's own host elements; nothing reaches `vite build`. Version 0.3.0.
