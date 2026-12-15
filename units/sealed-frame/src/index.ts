/**
 * The sealed-frame unit: shows untrusted content in a sandboxed iframe that cannot reach the page, the sign-in or the network.
 */
import type { ComponentProps } from "react";
import SealedFrame from "./SealedFrame";

export { SealedFrame };
export default SealedFrame;
export type SealedFrameProps = ComponentProps<typeof SealedFrame>;
export type { SealedFrameHandle, FrameFailKind } from "./SealedFrame";
export type { FrameCallbacks } from "./frameSession";
export { BEAT_LIMIT_MS, FLOOD_LIMIT, NEED_LIMIT, READY_LIMIT_MS, START_LIMIT_MS, TICK_MS } from "./frameLimits";
export { readTheme } from "./frameTheme";
export { frameCsp, frameHtml, newNonce } from "./frameHtml";
export {
  ASSET_NAME,
  MAX_LINK_CHARS,
  MAX_STATE_KEYS,
  MAX_STATE_KEY_CHARS,
  MAX_STATE_STRING,
  readFrameMessage,
  safeLink,
} from "./frameProtocol";
export type {
  AppMessage,
  AssetMessage,
  CmdMessage,
  FrameErrorCode,
  FrameMessage,
  FrameState,
  FrameStateValue,
  StartMessage,
  ThemeMessage,
} from "./frameProtocol";
export { copyLoaded, FETCH_PARALLEL, forgetLoadedFrames, FrameStaleError, loadFrame, loadLazyAsset } from "./frameLoader";
export type { LoadedFrame } from "./frameLoader";
export { num } from "./num";
