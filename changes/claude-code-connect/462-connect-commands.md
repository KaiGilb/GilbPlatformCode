---
unit: claude-code-connect
kind: fixed
audience: user
breaking: false
action: none
pr: 462
---
claude-code-connect 0.2.9: the install and sign-in lines in the Connect window are the ones that work in the same window. Codex on Mac and Linux installs into the home folder and signs in with ~/.local/bin/codex login; on Windows the commands are npm.cmd and codex.cmd. Grok signs in with ~/.grok/bin/grok login, and the line says this chat uses the model Grok 4.7 or newer. Windows Claude Code shows Anthropic's PowerShell install line. On Linux, curl, bubblewrap and socat come first.
