---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 332
---
A background agent started from a code chat is no longer stopped 10 minutes after the reply; it runs up to 10 hours, and every bridge stop of a turn now writes one log line with its reason.
