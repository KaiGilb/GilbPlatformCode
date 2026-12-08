---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: 371
---
claude-code-bridge 0.5.13: an app's Style Studio can now write the chosen style into the project's starter app at once (new routes /v1/style/apply and /v1/style/undo), and take it back. The bridge writes one file, public/style.tokens.json, keeps the old one outside the project, and runs no command.
