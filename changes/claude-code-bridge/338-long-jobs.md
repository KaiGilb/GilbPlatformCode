---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 338
---
A job that runs for hours is no longer ended by one stray socket error, and it no longer gets stuck after its 600th platform call: the bridge logs a plain socket error once a minute and goes on (any other crash still ends it with exit code 1 and a cleaned stack), a message the person sends into a running job gives it a fresh tool budget and a fresh platform turn id, and on macOS the Mac is kept from idle sleep while a live job runs.
