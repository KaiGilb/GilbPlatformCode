---
unit: claude-code-bridge
kind: fix
audience: user
breaking: false
action: none
pr: 393
---
claude-code-bridge 0.8.7: while the bridge pushes to your GitHub repository, your push token can no longer be read from git's environment by other programs on your Mac or Linux computer; git now gets it through a private channel. Windows is not covered yet: there the token is still in git's environment.
