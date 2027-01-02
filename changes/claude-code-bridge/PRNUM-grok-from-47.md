---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: PRNUM
---
This chat uses Grok from version 4.7. A turn that names no model uses the highest Grok version on the account, from 4.7 up, so an account that has Grok 5 gets Grok 5 even when Grok's own default is still 4.7. The bridge version stays 0.11.0.
