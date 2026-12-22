// Only for the live sign-in check against production. 5197 is one of Gilb's own two rigs, which get
// cookies; other localhost ports from 1024 are admitted without them (a full sign-in there is not yet
// measured) (RuleRigdevProdFirstPartyOrigin). It is GilbApp's port, so GilbApp's dev server must be off. Start this only through `npm run dev:live`.
import { mergeConfig } from "vite";
import base from "./vite.config";

export default mergeConfig(base, {
  server: { port: 5197, strictPort: true },
  preview: { port: 5197, strictPort: true },
});
