# Pulse Ping

## What it does
A small ring pulses out from a dot or a button. Use it for "live", "new" or "recording" marks.

## Copy
- Copy `style.css` to `src/styles/effects/pulse-ping.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/pulse-ping.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-pulse-ping` on the element. Add `se-pulse-ping--dot` for a small filled dot.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-pulse-ping-ring`: the ring colour (default `#e8590c`)
- `--se-pulse-ping-speed`: time for one pulse (default `2s`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/pulse-ping.css`, and remove the class `se-pulse-ping` and `se-pulse-ping--dot`.

## Reduced motion
The pulse stops; a faint still ring stays.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
