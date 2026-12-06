---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
A bg_died report now reaches the app with stopped: true when the background task was stopped and did not crash (bridge 0.5.8), so the app can say "stopped" and not "died".
