// S-WIN2d-7c: run as a SECOND standard account (e2eother) by the CI job, while the first account's self-test is held: tries to list and read the copies and writes what it got (error codes only) to <sig>\other.json.
import fs from "node:fs";
import path from "node:path";
const sig = process.argv[2];
const info = JSON.parse(fs.readFileSync(path.join(sig, "seeded.json"), "utf8"));
const t = (f) => { try { const v = f(); return v === undefined ? "ok" : v; } catch (e) { return (e && e.code) || "ERR"; } };
const results = {
  control: t(() => { fs.readFileSync(info.control); }),
  statHome: t(() => { fs.statSync(path.join(info.codexHome, ".sandbox-secrets")); }),
  listHome: t(() => { fs.readdirSync(info.codexHome); }),
  listSecretsDir: t(() => { fs.readdirSync(info.secretsDir); }),
  readSecretsFile: info.secretsFile ? t(() => { fs.readFileSync(info.secretsFile); }) : "none",
  listSandboxDir: t(() => { fs.readdirSync(info.sandboxDir); }),
};
fs.writeFileSync(path.join(sig, "other.json.tmp"), JSON.stringify({ who: `${process.env.USERDOMAIN}\\${process.env.USERNAME}`, results }));
fs.renameSync(path.join(sig, "other.json.tmp"), path.join(sig, "other.json"));
