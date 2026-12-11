---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: 392
---
claude-code-bridge 0.9.0: Codex can now run a chat turn, a code turn, a hand-off and a research step through the bridge, when Codex is ready on the computer. A Codex code turn writes only inside the folder you chose, and you allow it once for the session; "ask before each change" is not available on Codex yet. A Codex code turn cannot read your keys, your shell history or Codex's own conversations and sign-in, cannot write Claude Code or Codex settings, hooks or MCP servers in the folder or in the projects inside it (nor read the settings of those projects), and does not work in a folder whose name has [ ] { } * ? " or \ in it. A Codex code turn cannot use git inside a repository nested in the chosen folder; choose that repository as the folder. It cannot read your shell start files (.zshrc, .zprofile, .bashrc and the like). The list of places it cannot read is a list of known secret places, not everything, and does not run the folder's own Codex settings, tools or hooks. Nothing changes for a person who uses Claude only. Codex 0.174 or newer works; the bridge checks each new Codex version's limits by itself before the first code turn on it, and turns code turns off on a version that does not pass, while chat on Codex keeps working; a check that could not finish in time just asks you to try again.
