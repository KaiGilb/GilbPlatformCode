---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: JOIN
---
claude-code-client 0.5.6: applyStyle and undoStyle call the bridge's style routes (also allowed in bridgePost), and bridgeInfo reports styleApply (as 0.4.13 on the 0.5 line). The rest of the 0.4.11 to 0.4.13 line was already on main (0.5.3, 0.5.5).
