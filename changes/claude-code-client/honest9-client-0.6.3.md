---
unit: claude-code-client
kind: fixed
audience: developer
breaking: false
action: none
pr: 0
---
claude-code-client 0.6.3. `CODEX_NO_EACH_WRITE`, the sentence `sendTurn` throws before any request for a Codex code turn with `approval: "each-write"`, now says "Turn off Ask before each write in the ⋯ menu, or choose Claude Code under Engine." instead of "Choose Session approval for Codex, or use Claude Code to be asked each time." GilbApp has no control called Session approval. An app whose own controls have other names should show its own words. The bridge still answers the same refusal with the older last sentence; it is reached only by a page that does not use this client.
