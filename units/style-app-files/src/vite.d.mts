export interface StylePlacePickerOptions {
  /** Show the fixed "Pick a place" button. Default true. Alt+Shift+P toggles pick mode either way. */
  button?: boolean;
}
export interface StyleAppFontsOptions {
  /** The sheet, relative to the app root. Default "public/style.tokens.json". */
  tokensPath?: string;
  /** The dev-only place picker. Default on; `false` leaves it out; an object sets its options. */
  placePicker?: boolean | StylePlacePickerOptions;
}
export interface StyleAppFontsPlugin {
  name: string;
  configResolved(config: { root?: string }): void;
  buildStart(): Promise<void>;
  configureServer(server: { watcher: { add(path: string): unknown; on(event: string, fn: (path: string) => void): unknown } }): void;
}
export interface StylePlacePlugin {
  name: string;
  apply: "serve";
  enforce?: "pre";
  configResolved?(config: { root?: string; mode?: string }): void;
  transform?(code: string, id: string): { code: string; map: object } | null;
  transformIndexHtml?(): { tag: string; children: string; injectTo: "body" }[];
}
/** The dev-only place picker: [JSX source transform, injected client]. Both are `apply: "serve"`: nothing reaches `vite build`. */
export function stylePlacePicker(options?: StylePlacePickerOptions): [StylePlacePlugin, StylePlacePlugin];
/**
 * Add it to `plugins` in vite.config.ts. An array, [fonts plugin, ...stylePlacePicker()], that Vite flattens; the fonts plugin's own
 * members are on the array too, so using the result as one plugin still works.
 */
export function styleAppFonts(opts?: StyleAppFontsOptions): StyleAppFontsPlugin & (StyleAppFontsPlugin | StylePlacePlugin)[];
