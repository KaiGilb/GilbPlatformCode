# Aurora Gradient

## What it does
Slow bands of blurred light that drift behind the content. Good behind a hero or a sign-in panel.

## Copy
- Copy `style.css` to `src/styles/effects/aurora-gradient.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/aurora-gradient.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-aurora-gradient` on `<body>`. One place: put it on the block (the bands are clipped to it).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-aurora-gradient-speed`: time of one drift (default `24s`)
- `--se-aurora-gradient-strength`: how strong the light is (default `45%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/aurora-gradient.css`, and remove the class `se-aurora-gradient`.

## Reduced motion
The drift stops (`animation: none`); the bands stay as a still picture. Keep the `prefers-reduced-motion` rule in the file.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
