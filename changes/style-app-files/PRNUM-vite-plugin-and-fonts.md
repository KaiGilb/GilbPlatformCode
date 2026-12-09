---
unit: style-app-files
kind: feature
audience: developer
breaking: false
action: none
pr: PRNUM
---
New subpath `@kaigilb/gilbplatformcode-style-app-files/vite` with `styleAppFonts()`: a Vite plugin that copies the fonts the app's style file names into `public/fonts/` and writes `public/fonts.css`, at dev start, at build start, and whenever `public/style.tokens.json` changes (reload the page to see them). The package now brings every `@fontsource/*` font the Style Studio offers (a test keeps the two lists equal), and `exportFonts` looks for a font in the app first, then in this package, so an app needs no font packages of its own. Version 0.2.0.
