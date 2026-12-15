---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: PRNUM
---
On Windows, the push to GitHub is now sent by the bridge itself (it reads the remote's refs, has git pack the commit, and posts the pack with the login in one header), so git is never given the token; macOS and Linux are unchanged.
