---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 0
---
A background task that ends with status "stopped" (the agent stopped it, or the CLI's own time limit did) is no longer reported as a death: bg_died carries stopped: true and says "The background task was stopped."; failed and killed are reported as before. This build (0.5.8) is 0.5.7 plus the turn queue and this change, and has no GitHubSync.
