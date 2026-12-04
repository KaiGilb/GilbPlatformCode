---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
A chat can now hand a research brief to a web run on the person's own Claude Code. The person approves the brief on a card first, and the brief is refused if it copies platform answers. The run has only WebSearch plus the bridge's own open_page and save_findings, opens only addresses its searches returned, and answers only with checked findings. A paired GET /v1/hello has webHop: 1; --no-web or GILB_NO_WEB=1 turns the hand-off off.
