# Coding set-up of this codebase (GilbPlatformCode)

Merge check: run through the logging wrapper, at the change's last commit, before the change merges to main. Do not cut its output; its last printed line is its verdict.
Merge check wrapper: cd ~/Developer/codequality && npm run check:logged -- --by <agent name> --repo <this working copy> --codebase GilbPlatformCode --head <last commit>
Give --base only when the change does not start from main. Add --mechanical when the change carries the label line of Rule_Code_git-workflow.Size, and --spread <module> for each module of a 'Spread:' line.

Secret scanner: ~/Developer/codequality/tools/gitleaks-8.30.1/gitleaks, with the config ~/Developer/codequality/gitleaks.toml
Secret scanner command, on the commits of the change: cd <this working copy> && ~/Developer/codequality/tools/gitleaks-8.30.1/gitleaks git --no-banner --redact --config ~/Developer/codequality/gitleaks.toml --log-opts "origin/main..HEAD" .
Local secrets files: this code library has none. The .env.example files of two apps hold placeholders only, and the apps read no environment value.

Dependency scanner: ~/Developer/codequality/tools/osv-scanner-2.7.1/osv-scanner, offline, from the local copy of the vulnerability list ~/Developer/codequality/osv-db, with the config ~/Developer/codequality/osv-scanner.toml
Dependency scanner command, for each unit the change touches: cd <this working copy> && env HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 ALL_PROXY=http://127.0.0.1:9 OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=~/Developer/codequality/osv-db ~/Developer/codequality/tools/osv-scanner-2.7.1/osv-scanner scan source --offline --verbosity error --config ~/Developer/codequality/osv-scanner.toml --lockfile <unit folder>/package-lock.json
A unit is a folder of units/, web-units/ or apps/ with its own package-lock.json (there is no lock file at the root). Give one --lockfile for each unit the change touches, for example --lockfile units/<unit>/package-lock.json --lockfile units/<other unit>/package-lock.json.
Lock-only npm command (no install, no install scripts), run in the unit's folder: cd <unit folder> && npm install --package-lock-only --ignore-scripts

Routes: units/claude-code-bridge/
The bridge there (src/bridge.ts, src/renderPdf.ts; built into bridge/bridge.mjs) is a program that listens on 127.0.0.1 and answers requests from a web app's page; no other unit holds a request handler outside its tests and the middlewares of its Vite plugin, which run only in a host app's dev or preview server.

Tests and types, for each unit the change touches: cd <unit folder> && npm test (vitest run), one file: npm test -- <test file>; npm run typecheck (tsc --noEmit). The repository's own proof of a unit and of the units built on it: node scripts/proof.mjs <unit> (it runs npm ci first).
