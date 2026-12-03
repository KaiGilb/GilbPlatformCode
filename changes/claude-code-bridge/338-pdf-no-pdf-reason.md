---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 338
---
When Chrome makes no PDF, the answer now names how it ended (its exit code, or the signal that stopped it) and the bridge log gets one line with the exit code, signal, run time and the end of Chrome's own messages, with no secret and no page content.
