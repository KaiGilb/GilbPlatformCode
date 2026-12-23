/**
 * The website section menu unit (React): the header button that says where you are, and the large panel that
 * takes the visitor anywhere on the site. The script for a page without React is the `./enhance` entry.
 */
export { SectionMenu, type SectionMenuProps, type SectionMenuHandle } from "./SectionMenu";
export { currentSectionId, normalisePath, placesFor, type WebMenu, type WebMenuCta, type WebMenuLink, type WebMenuSection } from "./menu";
export { DEFAULT_WEB_LABELS, HOVER_CLICK_GRACE_MS, HOVER_INTENT_MS, type WebMenuLabels } from "./labels";
export { enhanceSectionMenu, enhanceSectionMenus } from "./enhance";
