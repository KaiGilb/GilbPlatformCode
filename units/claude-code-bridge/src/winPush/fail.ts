/**
 * The failure of the in-process push, in the outcome classes the bridge's push result already has (Step.WinInProcessPush).
 * Its text is written by this module from fixed words and a status or error code; it never holds the server's text, a header or a URL, so no token can be in it.
 */

/** The same seven classes as the bridge's PushCode. */
export type WinPushCode = "auth" | "link-broken" | "network" | "rate-limited" | "too-large" | "rejected" | "unknown";

/** A push step that failed: the class, whether a later try may differ, and whether the step was stopped from outside (the time limit) rather than failing by itself. */
export class WinPushFail extends Error {
  readonly code: WinPushCode;
  readonly retry: boolean;
  readonly stopped: boolean;
  constructor(code: WinPushCode, retry: boolean, message: string, stopped = false) {
    super(message);
    this.name = "WinPushFail";
    this.code = code;
    this.retry = retry;
    this.stopped = stopped;
  }
}
