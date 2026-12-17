---
unit: claude-code-client
kind: feature
audience: user
breaking: false
action: none
pr: 395
---
claude-code-client 0.6.2: reads two more fields of the bridge's hello (bridge 0.9.1). `codeInFilesOnly: true` on the Codex entry says Codex may run a code turn in the Windows folder-only mode. `helperEfforts: true` on an engine entry says it applies an effort per kind of job; `sendTurn` takes `helperEfforts` (coding, writing, reading) and sends it only for kinds that have a helper and only to a bridge that says so. An older bridge is sent nothing new.
