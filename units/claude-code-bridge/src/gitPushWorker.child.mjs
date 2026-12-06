/**
 * TEST HELPER of gitPushWorker.test.mjs: one bridge as a real process, so the test can kill it in the middle of a push and start it again on the same state folder.
 *
 * It takes its options as one JSON argument and prints one line `{"port":…,"code":…}` when it listens. Its log lines go to stderr.
 * WHY a file of its own: the push's test seam (`push.remoteBase`, a local folder of bare repos in place of GitHub) is an argument of createBridge and of nothing else;
 * no environment name, command-line flag or request of the real bridge reaches it. So a test that needs a second process starts createBridge itself, here.
 */
import { createBridge } from "../bridge/bridge.mjs";

const o = JSON.parse(process.argv[2]);
const bridge = createBridge({
  port: 0,
  claudeBin: o.fake,
  allowedOrigins: [o.app],
  workDir: o.workDir,
  home: o.home,
  workspace: o.ws,
  stateDir: o.stateDir,
  codePlatform: process.platform === "win32" ? "win32" : "darwin",
  env: process.env,
  log: (line) => process.stderr.write(`${line}\n`),
  push: { remoteBase: o.remoteBase },
});
await bridge.start();
process.stdout.write(`${JSON.stringify({ port: bridge.port, code: bridge.pairingCode })}\n`);
