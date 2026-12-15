---
unit: claude-code-client
kind: fix
audience: user
breaking: false
action: none
pr: 0
---
claude-code-client 0.6.1: one unknown Codex effort or one malformed model in the bridge's hello no longer hides Codex. An effort the page does not know (Codex 0.177.4 lists `persistent` on gpt-6.3-astra) is dropped and never offered or sent; a malformed model is skipped and the others stay. A malformed core field of the Codex entry still drops it.
