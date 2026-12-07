---
unit: claude-code-client
kind: fix
audience: developer
breaking: false
action: none
pr: 365
---
claude-code-client 0.5.5: a page keeps at most 3 hand-offs open at once and queues the rest, says 'busy' instead of 'not reachable' when its connections to the bridge are full, shows when it waits for a free connection, and passes the turn's limits to the AI (as 0.4.12).
