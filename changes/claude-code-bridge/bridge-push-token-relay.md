---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
The bridge (0.7.0) can now be handed a GitHub token for one project (`POST /v1/git/push/token`, which links the project to that repository on the first token, refuses a token for another repository, and keeps the token in memory only until 5 minutes before it expires) and says where a project's push stands (`GET /v1/git/push/status`), and the git child of a push gets an empty home folder of the bridge's own and only the four `HTTPS_PROXY` / `NO_PROXY` settings; nothing is pushed yet, so `git_saved.pushed` stays `no-link`.
