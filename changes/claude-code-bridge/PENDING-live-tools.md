---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: PENDING
---
Platform tool calls of a background job keep working after a page reload and with two tabs open, and a message sent into the job is part of what the platform sees; a call whose page has gone is answered after 60 s with a sentence saying it may or may not have run.
