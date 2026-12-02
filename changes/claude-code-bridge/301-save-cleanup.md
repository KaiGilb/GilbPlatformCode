---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 301
---
On Windows, the first save of a big project no longer fails with "ENOTEMPTY" when a leftover work folder in .git is still busy. Clearing that folder is now tried again for a moment, it never changes the result of the save, and anything left over is removed at the next save and named in the bridge log.
