---
unit: claude-code-client
kind: fix
audience: developer
breaking: false
action: none
pr: 339
---
A live job's replies carry `budgetSpent: true` when the platform used up its tool rounds, and the kept session follows the job's replies and messages so the next turn resumes the same Claude session.
