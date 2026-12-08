---
unit: style-studio
kind: added
audience: developer
breaking: false
action: none
pr: 372
---
The package root now exports `FONT_CATALOGUE`, `CatalogueFont` and `FontCategory`, so a host can list the bundled fonts without a deep import. With `useStyleStudio`, `whyNoSave` for a contrast failure now reads "Every contrast check must pass first (see Check & export).", and the One-colour help points to Check & export instead of a Save tab.
