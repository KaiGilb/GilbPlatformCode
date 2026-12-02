---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 337
---
Making a PDF can no longer end the bridge: the PDF's local proxy ignores a reset on a socket it has refused (CONNECT or upgrade), which used to be an uncaught error that would stop the bridge and any running job.
