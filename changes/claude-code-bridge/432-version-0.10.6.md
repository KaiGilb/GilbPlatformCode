---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: 432
---
claude-code-bridge 0.10.6: on Linux, `--install` now sets up an always-on bridge that starts when you log in and restarts if it stops (no sudo), `--uninstall` and `--status` work, and the bridge tells you to install bubblewrap and socat when Claude Code's sandbox cannot start.
