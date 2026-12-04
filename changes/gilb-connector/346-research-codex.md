---
unit: gilb-connector
kind: feature
audience: developer
breaking: false
action: none
pr: 346
---
A hand-off on Codex can now search the web for a research question (ask_agent_research). It needs Codex 0.174. A guard checks every tool call Codex makes; the run is stopped and nothing is kept if a call was not allowed or the guard did not run. This is version 0.6.11; download the new `~/.gilb-connector.mjs` to get it. The research run loads none of your skills or project instructions. Your own global Codex instructions (AGENTS.md) are still sent to OpenAI with the run, as in any Codex use. With hooks of your own in Codex, research runs on Claude Code only.
