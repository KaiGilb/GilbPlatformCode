---
unit: claude-code-bridge
kind: feature
audience: user
breaking: false
action: none
pr: 395
---
claude-code-bridge 0.9.1: Codex code turns now run on Windows and the nested rules on Windows and Linux are true. On Windows a Codex code turn needs a one-time setup first (open PowerShell with "Run as administrator" and run `codex sandbox setup --elevated --current-user`); until then the turn says so, and chat on Codex keeps working. The bridge makes `.claude`, `.codex` and `.mcp.json` at the top of the chosen folder when they are missing and tells you once. A folder inside your user profile works, but tools whose files live in your home folder (such as `.config`, `.npm`, `.docker` and `.aws`) cannot be read. On Linux and Windows, tool files (`.claude`, `.codex`, `.mcp.json`) that already exist in nested folders when a turn starts are protected; new ones made during the turn are moved to a quarantine folder afterwards and you are told (nothing is deleted); nested git repositories are handled the same as for Claude Code. A folder with too many files for the bridge to check is refused. On every system, including macOS, a turn is refused when a file in the folder is a second name (hard link) for a protected file outside it. macOS behaves as before. Codex code turns on Windows need an administrator account in this release: a standard account gets Codex chat and Claude Code, and the bridge says so in one sentence instead of starting a check that cannot pass; standard accounts are planned. A Codex code turn also runs in the chosen folder when the computer's folder mode is files-only (the folder mode Claude Code has on Windows): it runs in Codex's own folder-bound Windows sandbox.
