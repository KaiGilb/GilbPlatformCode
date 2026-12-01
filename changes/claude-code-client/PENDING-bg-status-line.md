---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: PENDING
---
Chat shows 'Background work running' with Stop, and lets you keep writing. An app passes `live: true` on a code turn and shows the `reply`, `bg_status` and `bg_died` events it gets in `onEvent`. After a reload it calls `attachTurn` with the turn's id, so the page reads the turn again and gets each missed message exactly once.
