---
unit: claude-code-client
kind: added
audience: developer
breaking: false
action: none
pr: 433
---
claude-code-client 0.6.4, for bridge 0.10.6. A hand-off's nested turn (not a research one) now sends `approvals: 1`, so the bridge lets a hand-off of a Claude code turn work with exactly its turn's local tools, folder, access and approval. Because that hand-off can now ask the person (a command, a web page, each write), a nested `approval_request` is relayed like the person's own: `onApproval` gets the request with `hop: true` and the agent's `role`, the `approval_request` and `approval_done` events carry `hop: true`, the answer goes to the hand-off's own turn id, and a malformed question is denied. A page that has no `onApproval` denies such a question at once. Against an older bridge nothing changes: it ignores `approvals`.
