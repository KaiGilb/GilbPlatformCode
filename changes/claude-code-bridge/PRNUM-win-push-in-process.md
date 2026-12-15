---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: PRNUM
---
claude-code-bridge 0.10.0: on Windows the push to GitHub no longer gives git the GitHub push token: the bridge sends the push itself, so other programs on the computer cannot read the token from git's environment. macOS and Linux are unchanged. This build is the first one with this path and has not yet been measured on a real Windows computer or against GitHub.
