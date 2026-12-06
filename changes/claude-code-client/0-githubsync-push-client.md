---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
Version 0.5.3 is the push side of GitHubSync for bridge 0.8.2: `git_saved` is kept for every `pushed` word (it was dropped once a project was linked), the four push events reach the app typed, `pushToken()` and `pushStatus()` talk to the bridge's push routes without ever logging the token, and `bridgeInfo().options.git.push` is true only when the bridge says so.
