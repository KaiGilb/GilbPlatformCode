---
unit: claude-code-connect
kind: fix
audience: user
breaking: false
action: none
pr: 0
---
claude-code-connect 0.2.1: "Your bridge is out of date" shows only when the bridge's hello has no `engines` list. When the list is there but has no Codex entry the page can read, it says "Codex sent a model list this page cannot read. Update GilbApp's page (reload it), and if it stays, tell us."
