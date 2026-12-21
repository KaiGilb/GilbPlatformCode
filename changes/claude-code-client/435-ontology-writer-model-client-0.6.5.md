---
unit: claude-code-client
kind: changed
audience: developer
breaking: false
action: none
pr: 435
---
claude-code-client 0.6.5. A run whose offered tools hold `mint_term`, `mint_taxa`, `change_term` or `refuse_term` (only Agent.Concept is offered them) never runs on a small model. A hand-off of such a run is sent with `model: "opus"` on Claude (over `roleModels` and the turn's model), or with the newest `gpt-<version>-sol` of the bridge hello's Codex list on Codex. A turn whose main agent writes ontology is sent the same model instead of `opts.model`. On Codex with no Sol model the hand-off is closed and answered as an error, and `sendTurn` throws a 400 before the bridge is asked to start; nothing falls back to another model. A turn that writes ontology also sends no coding helper and no `delegateCoding: true`. Other runs are unchanged.
