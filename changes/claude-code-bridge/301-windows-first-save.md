---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 301
---
On Windows, the first save of a big project now has 240 s for each git call instead of 120 s (never more than what is left of 300 s for the whole save), and its `git add` flushes files in a batch. When a git runs over its limit, the bridge ends it with all the processes it started (`taskkill /T /F`), waits until it has really exited, and only then cleans up. If it cannot prove that git is gone, the save is refused with a message that says git may still be running, and its work folder and lock files are left alone. On Windows a lock is no longer removed because a recorded process number is gone, unless that number is the real git's own. The real git.exe is used when it can be found. If git cannot be proven gone, only that project's own save is affected: it is refused, and the save tries again at the next turn. Other projects are saved as usual.
