---
unit: claude-code-client
kind: fix
audience: developer
breaking: false
action: none
pr: 338
---
A message sent into a running job (sendInput) now names a fresh platform turn id, so a job that spent the platform's 600 rounds for one turn works again after the person's next message.
