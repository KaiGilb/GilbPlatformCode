---
unit: style-effects
kind: fixed
audience: developer
breaking: false
action: none
pr: 382
---
Text on an accent fill now uses the `--on-accent` token, as `style-runtime` writes it. The styles had read `--accent-ink` for this, which is accent-coloured text on the paper, so a button in a real app showed accent text on an accent fill. The recipe guide and READMEs now define both tokens, and the host check fails any `var(--accent-ink, #fff…)`.
