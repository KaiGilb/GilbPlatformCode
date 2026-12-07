---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
---
claude-code-bridge 0.8.3: a request over the size limit gets a readable 413 instead of a dropped connection; a tool's answer may be up to 16 MB (as 0.5.10).
