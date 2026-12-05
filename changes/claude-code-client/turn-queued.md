---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
A turn that waits for a place on the bridge (bridge 0.5.8 runs twelve at once and queues the rest) now reaches the app as a turn_queued event with its place in line and the line of text to show, until turn_started arrives.
