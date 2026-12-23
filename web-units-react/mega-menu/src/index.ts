/**
 * The website mega-menu unit (React): a top sheet of grouped links, a native popover. The script for a page
 * without React is the `./enhance` entry.
 */
export { MegaMenu, type MegaMenuProps } from "./MegaMenu";
export { enhanceMegaMenu, enhanceMegaMenus, type CloseReason } from "./enhance";
export { FOCUSABLE_SELECTOR, nextFocusIndex } from "./focusTrap";
export type { MenuCta, MenuGroup, MenuItem, MenuStack } from "./types";
