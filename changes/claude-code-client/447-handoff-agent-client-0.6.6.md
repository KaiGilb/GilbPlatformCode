---
unit: claude-code-client
kind: added
audience: developer
breaking: false
action: none
pr: 447
---
claude-code-client 0.6.6, for bridge 0.10.10. The events of a Codex code hand-off (`code_activity`, `code_tool_error`, `tool_start`, `tool`, `files_changed`) carry `agent`, the name the bridge gives (cut to 200 characters), beside `hop: true`. When the hand-off's answer or error names the changed files, the page gets one `files_changed` with `hop: true` before it. With an older bridge or a Claude hand-off the events are as before. The person's own turn is unchanged.
