---
unit: claude-code-bridge
kind: fixed
audience: user
breaking: false
action: none
pr: 442
---
claude-code-bridge 0.10.8: Open app now opens an app whose config pins a port the bridge does not serve on (for example 5251), or the port of a paired page, on a steady port of the project's own; if Open app still does not open the app, the AI gives one terminal command instead. A port the bridge picked that another program takes before the bridge can listen on it (seen as possible on Linux) is replaced by the next one, up to five tries.
