---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: PRNUM
---
A save no longer refuses with "Another git is busy" because a leftover of a dead bridge process could not be removed: the start-of-save sweep now tries each leftover on its own, logs the one that fails, and still removes the dead process's index lock.
