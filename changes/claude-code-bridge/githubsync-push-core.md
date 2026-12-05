---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
The bridge now holds the core of the push to a person's GitHub repository (the URL rule, a git child that gets the token in one environment value only, a fast-forward push to `main` with a `gilb/sync-<date>` branch when `main` holds other history, and a push queue with its log), with tests; nothing calls it yet, so nothing is pushed and `git_saved.pushed` stays `no-link`.
