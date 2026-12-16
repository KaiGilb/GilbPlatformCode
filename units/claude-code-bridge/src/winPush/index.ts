/**
 * Step.WinInProcessPush: the Windows push done inside the bridge (the token is held in Node's memory and goes to GitHub as one Authorization header; git never gets it).
 * Entry file of the module. PR1 holds only the wire parsers (src/winPush/wire.ts), which the module's own later files use; the entry gains its exports when the bridge
 * starts calling the module (PR4), so no name stands here that no other module imports.
 */
export {};
