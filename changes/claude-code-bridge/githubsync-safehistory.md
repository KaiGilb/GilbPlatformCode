---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
The local git save now writes its history from the person's own words. A commit title comes from what the person typed: the lines GilbApp puts at the top of a prompt (the chat's project, the chat's key, the time line and the focus line) are left out, and any other text in square brackets stays. The secret scan reads more kinds of secret: passwords (in `.env` lines such as `PASSWORD=` and in `password:` lines of config files), values in padded quotes, Slack webhook URLs, and names such as `JWT_SECRET`. Placeholders such as `${DB_PASSWORD}`, `changeme` and `process.env.X` pass. Every pattern runs in linear time, so a 1 MB file is scanned in milliseconds, not minutes. `redactSecrets` takes the file name as an optional second argument so that it agrees with the scan. The bridge log gets one quiet line for each file left out of a save (its path and the reason, never the secret). One known loss stays and is pinned by a test: a bare `JWT_SECRET=` value whose first digit comes after 64 characters is not caught.
