---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 301
---
The local git save takes its git only from PATH entries outside the project and the code folder (an empty or relative entry, or a link, junction, `subst` drive or 8.3 name of the project, is dropped) and gives its git calls that same PATH; a config file that is not a plain file of at most 1 MiB is refused before git reads it; a git that may still be running is remembered by the git folder's inode as well as its path, so renaming the project does not pass it; a hard link in an undeletable leftover is refused with its full path and what to do.
