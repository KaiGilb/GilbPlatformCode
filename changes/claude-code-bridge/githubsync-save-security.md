---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 0
---
The local git save is harder to misuse from inside a project. It never runs git inside a nested repo or gitlink: those are left out and listed in `skipped`, and an existing gitlink keeps the commit it had. `git add` runs with a private git folder, so the project's own filters and attributes cannot start a program during the save. The folder is held until its save ends (a second turn in it gets 429), and the hold is released whatever happens. Error texts no longer show git's own program path. Windows `.git` deny rules now use Claude Code's `//c/...` path form. On a Windows bridge the check for writes under `.git` and `.claude` now splits a path at backslashes too, so it no longer lets `P\.git\config` through, and a Windows path with no drive letter gets its rules with `/`.
