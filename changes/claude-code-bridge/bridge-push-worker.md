---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
The bridge (0.8.0) now pushes a saved commit to the linked GitHub repository in the background after a save: `git_saved.pushed` says `no-link`, `pushing`, `queued` or `pushed`, and the project's open turn streams get the events `git_push_queued`, `git_pushed`, `git_push_error` and `git_push_token_request`. The push was tested on macOS against a local stand-in repository and has not yet been run against GitHub.
