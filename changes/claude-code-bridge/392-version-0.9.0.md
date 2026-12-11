---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: 392
---
claude-code-bridge 0.9.0: Codex can now run a chat turn, a code turn, a hand-off and a research step through the bridge, when Codex is ready on the computer. A Codex code turn writes only inside the folder you chose, and you allow it once for the session; "ask before each change" is not available on Codex yet. A Codex code turn cannot read your keys or Codex's own sign-in, does not run the folder's own Codex settings, tools or hooks, and still follows your saved always-allow rules in Codex. Nothing changes for a person who uses Claude only.
