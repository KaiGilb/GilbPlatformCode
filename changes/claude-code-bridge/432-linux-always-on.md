---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 432
---
On Linux, `--install` now sets up an always-on bridge as a systemd user unit (no sudo, restarts after 30 seconds like the Mac), `--uninstall` and `--status` work, and the bridge checks for the two programs Claude Code's sandbox needs (bubblewrap and socat) and names the apt line when one is missing.
