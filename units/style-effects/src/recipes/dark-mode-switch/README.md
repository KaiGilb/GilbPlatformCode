# Dark Mode Switch

## What it does
A button that flips the app between light and dark and remembers the choice. This recipe adds a short colour fade and sets `color-scheme`.

## Copy
- Copy `style.css` to `src/styles/effects/dark-mode-switch.css` and import it once in `src/main.tsx`: `import "./styles/effects/dark-mode-switch.css";`.
- The switch is not written here. Import `ThemeToggle` from `@kaigilb/gilbplatformcode-style-runtime/react` (the app already takes style-runtime) and render `<ThemeToggle />` in the header. It sets `html[data-theme]` and remembers the choice. Do not write theme code of your own.
- `ThemeToggle` applies the stored choice when it mounts; nothing else is needed.

## Apply
Put `se-dark-mode-switch` on `<body>`. Put the button in the header (see Copy).

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/dark-mode-switch.css`, and remove the class `se-dark-mode-switch` and the `ThemeToggle`.

## Reduced motion
The colour fade stops (`transition: none`); the switch itself has no motion. Keep the `prefers-reduced-motion` rule in the file.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
