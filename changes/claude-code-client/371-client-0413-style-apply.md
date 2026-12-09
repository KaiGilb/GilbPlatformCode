---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 371
---
Client 0.4.13: applyStyle and undoStyle call the bridge's new style routes (also allowed in bridgePost), and bridgeInfo reports styleApply. A refusal comes back as data with its reason.
