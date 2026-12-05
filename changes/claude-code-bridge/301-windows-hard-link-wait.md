---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 301
---
On Windows, a save in a repo that was cloned with hard links no longer freezes for about one second per object, and if Windows refuses the last step of putting an object back, the last good copy is kept and named in the message.
