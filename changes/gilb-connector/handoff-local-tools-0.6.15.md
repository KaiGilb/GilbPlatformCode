---
unit: gilb-connector
kind: feature
audience: user
breaking: false
action: update the connector
pr: 433
---
A Claude hand-off from the connector now runs as your own Claude Code would: in the folder of your session, with its normal tools and your own settings, in `default` permission mode (only what your settings already allow, with no prompt). `GILB_HOP_PERMISSION_MODE` (`default`, `acceptEdits`, `bypassPermissions`) and `GILB_HOP_LOCAL_TOOLS=0` (the old behaviour) are read only from the connector's own environment. Research and Codex hand-offs are unchanged. Download the new `~/.gilb-connector.mjs` to get it. A hand-off with local tools runs in its own process group that is ended whole (and ends itself within about 35 seconds if the connector is killed), and it is offered no agent-starting or scheduling tools. It is also not offered SendMessage and ListAgents. A hand-off that leaves a program running in the background does not answer until that program ends or the time limit stops it; if the agent's own claude has to be force-killed, a command it started may be left running.
