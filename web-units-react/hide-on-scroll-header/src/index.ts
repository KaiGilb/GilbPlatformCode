/**
 * The website hide-on-scroll-header unit (React). The script for a page without React is the `./enhance` entry.
 */
export { HideOnScrollHeader, type HideOnScrollHeaderProps } from "./HideOnScrollHeader";
export { enhanceHideOnScrollHeader, enhanceHideOnScrollHeaders } from "./enhance";
export { createHeaderController, browserEnv, isSolid, DEFAULT_CONFIG, INPUT_EVENTS } from "./headerState";
export type { HeaderConfig, HeaderController, HeaderEnv, HeaderView } from "./headerState";
