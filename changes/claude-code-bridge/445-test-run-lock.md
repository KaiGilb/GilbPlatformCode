---
unit: claude-code-bridge
kind: changed
audience: developer
breaking: false
action: none
pr: 445
---
A full test run of this unit now waits while another full test run holds the shared lock on the computer; filtered, watch and CI runs do not wait.
