---
unit: style-studio
kind: added
audience: developer
breaking: false
action: none
pr: 369
---
A host can lay the Studio out itself: `useStyleStudio(props)` gives the sections (grouped, with counts), the chosen section's panel, the Live preview, the errors, `canSave`, `whyNoSave` and `save()`; there are `--gs-*` theme variables for the chrome, an embedded mode, and `onChange(sheet)` for drafts. `<StyleStudio>` looks and works as before.
