---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: 390
---
claude-code-bridge 0.8.6: git save is now off for every project until the person turns it on. A project nobody has chosen for gets no commit, no git folder, no .gitignore and no push, and the code folder's own save leaves it out. Turning save on for a project keeps it on, turning it off keeps it off, and both choices are remembered across restarts. A project that was saved before keeps its history, but new changes are saved again only after the person turns save on for it.
