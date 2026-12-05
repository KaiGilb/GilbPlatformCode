---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 301
---
The secret check before a save now takes the type and size of each staged file from git, not from the file in the project folder, so a file that is hidden from the work tree, replaced by a large clean one during the save, or named with bytes that are not UTF-8 can no longer get past it. A staged entry whose content cannot be read is left out and reported as "could not be checked". The commit holds exactly the tree that was checked. The folder where git writes the new objects is walked before they are added to the repo, and a project whose `.git` is a `gitdir:` pointer to a folder inside the project is refused. A file over 1 MiB is still not read by the check.
