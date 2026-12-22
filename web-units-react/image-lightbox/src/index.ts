/**
 * The website lightbox unit (React): pictures that are links to their large file and open full screen.
 * The script for a page without React is the `./enhance` entry; it fetches the viewer by itself.
 */
export { ImageLightbox, type ImageLightboxProps } from "./ImageLightbox";
export { LightboxScope, type LightboxScopeProps } from "./LightboxScope";
export type { LightboxWords } from "./labels";
export { enhanceImageLightbox, enhanceImageLightboxes, type EnhanceOptions } from "./enhance";
export { rehypeLightbox } from "./rehype";
