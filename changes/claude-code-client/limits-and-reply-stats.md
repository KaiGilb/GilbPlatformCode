---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
The page client now passes on the Claude plan's limit readings (the rate_limits turn event and the hello's limits) and each answer's replyStats, validated, so the chat can show the usage gauge and the last reply's figures.
