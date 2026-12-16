/**
 * Step.WinInProcessPush: the Windows push done inside the bridge (the token is held in Node's memory and goes to GitHub as one Authorization header; git never gets it).
 * Entry file of the module: the bridge's pushOnce asks winPushApplies and then calls runWinPush. The files behind it (wire, fail, proxy, http, pack, push) are the module's own.
 */
export { runWinPush, winPushApplies } from "./push.js";
export type { WinPushInput, WinPushResult, WinPushTest } from "./push.js";
