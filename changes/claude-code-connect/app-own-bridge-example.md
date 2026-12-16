---
unit: claude-code-connect
kind: docs
audience: developer
breaking: false
action: none
pr: 0
---
claude-code-connect 0.2.2: the README example gives the app its own `appId`, and the client the matching bridge port, so an app's Connect command does not replace GilbApp's bridge (client 0.6.2). No code change; one test now expects the app's own bridge lines.
