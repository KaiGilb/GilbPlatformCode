---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: 439
---
claude-code-bridge 0.10.7: on Linux, `--install` and the start warning try bubblewrap once and say plainly when Ubuntu's AppArmor restriction stops it (code turns stop, chat works, with Claude Code's own page for the fix); after `--install` the message says whether the bridge really answers or that an older bridge still holds the port; `--status` names that older bridge.
