---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 354
---
sendTurn takes `helpers` (a model for coding, writing and reading), refused with a plain error when the bridge's hello does not list them; the reply carries `helpers` and `helpersRan`, and `bridgeInfo().options.helpers` lists the models per kind. The kind names are exported. sendTurn also takes `roleModels` (agent role tag -> model): a hand-off to a platform agent, the research hand-off included, runs on the model the page names for its role.
