---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
Twelve turns now run at once (it was four), and a turn beyond that waits in a queue (first come first served, up to 24, a turn_queued event tells the page its place) instead of being refused with "Too many turns at once"; Stop or closing the stream takes a waiting turn out.
