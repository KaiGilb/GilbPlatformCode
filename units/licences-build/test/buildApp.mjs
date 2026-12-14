// Child process of buildApp(): node buildApp.mjs <root> [firstParty-regexp-source]
import { build } from "vite";
import { licencesPlugin } from "../src/index.mjs";

const [root, firstParty] = process.argv.slice(2);
await build({
  root,
  configFile: false,
  logLevel: "warn",
  plugins: [licencesPlugin(firstParty ? { firstParty: new RegExp(firstParty) } : undefined)],
});
