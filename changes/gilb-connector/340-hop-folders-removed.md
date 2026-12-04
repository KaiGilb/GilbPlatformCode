---
unit: gilb-connector
kind: fix
audience: developer
breaking: false
action: none
pr: 340
---
A hand-off's temp folder no longer stays on the computer after a failed start, a closed terminal or a crash, and a hand-off program that ignores a stop is ended. At start the connector removes old hand-off folders of its own (not on Windows). This is version 0.6.9; download the new `~/.gilb-connector.mjs` to get it.
