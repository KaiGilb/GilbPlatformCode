---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 335
---
Replies appear when the AI answers, not when its background work ends; closing the page's stream (a reload) no longer stops a running job (a real network loss is untested; the 10-hour wait is a value given to the CLI, not a measured run); a dead background agent is reported with its reason.
