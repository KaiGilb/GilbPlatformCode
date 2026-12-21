---
unit: gilb-connector
kind: changed
audience: user
breaking: false
action: none
pr: 435
---
gilb-connector 0.6.16. A hand-off that writes ontology (its tools include `mint_term`, `mint_taxa`, `change_term` or `refuse_term`, offered only to Agent.Concept) now always runs on Opus in Claude Code, whatever `--hop-model` says, and on the newest Sol model of your Codex's own list in Codex (read with `codex app-server` only when such a hand-off needs it, kept while the connector runs). With no Sol model, or a list that cannot be read, it does not start and nothing is written. If your Claude Code says it started a Haiku or Sonnet model for such a hand-off, the hand-off is stopped. Other hand-offs and research runs are unchanged. Download the new `~/.gilb-connector.mjs` to get it.
