export interface StyleAppFontsOptions {
  /** The sheet, relative to the app root. Default "public/style.tokens.json". */
  tokensPath?: string;
}
/** A Vite plugin (a plain object; this package does not import vite). Add it to `plugins` in vite.config.ts. */
export function styleAppFonts(opts?: StyleAppFontsOptions): {
  name: string;
  configResolved(config: { root?: string }): void;
  buildStart(): Promise<void>;
  configureServer(server: { watcher: { add(path: string): unknown; on(event: string, fn: (path: string) => void): unknown } }): void;
};
