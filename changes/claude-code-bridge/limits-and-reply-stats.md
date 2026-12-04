---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
The page now gets the Claude plan's limit readings (the CLI's rate_limit_event, validated, with ids dropped) in GET /v1/hello and as a rate_limits turn event, and each answer carries replyStats (time, steps, tokens per model, helpers, web, API-price equivalent).
