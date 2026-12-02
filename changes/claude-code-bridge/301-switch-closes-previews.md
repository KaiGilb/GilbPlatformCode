---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 301
---
Switching the code folder now answers only after the open previews are closed, so no preview port is still listening when the answer arrives. A close that fails gives a clear 500 answer.
