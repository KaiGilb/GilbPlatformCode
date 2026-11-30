---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 331
---
The bridge (0.5.2) offers a sandboxed code turn the tool `render_pdf`: it prints one HTML file of the project to `reports/<name>.pdf` with the person's own Chrome outside the sandbox, from a private copy of the file's folder, served only through an in-process proxy that refuses every other address (no network, no loopback, no file://), and never overwrites a file; and `bridge_approve` now always answers a valid allow or deny, so a bridge error no longer shows as "Permission prompt tool returned an invalid result".
