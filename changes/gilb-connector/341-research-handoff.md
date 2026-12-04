---
unit: gilb-connector
kind: feature
audience: developer
breaking: false
action: none
pr: 341
---
When the platform offers it, the AI can look something up on the web through `ask_agent_research` and get back findings with the address, a quote and the date read; it stays off unless the platform offers it, and `--no-web` turns it off; the question sent to the web is refused when it copies text the platform gave the chat, but a paraphrase, a short name or a split or reversed token can still get through, so check the question when Claude Code asks. This is version 0.6.10; download the new `~/.gilb-connector.mjs` to get it.
