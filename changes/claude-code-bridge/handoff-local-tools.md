---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 433
---
Version 0.10.6: a hand-off made from a code turn on Claude now runs with that turn's own local tools, folder, access mode, sandbox, approval mode and rules, and never more. The client must send `approvals: 1` with the hand-off; a paired GET /v1/hello has handoffLocalTools: true. One code hand-off runs at a time per turn, its writes are not saved on their own (the turn's save covers them), and a hand-off from a chat, a web run or a Codex turn still gets no local tools. A hand-off still cannot hand off again, and one that names its own project, approval or access is refused. It is admitted only while its turn's claude waits for that call (otherwise 409), and it keeps its place until its process group is gone.
