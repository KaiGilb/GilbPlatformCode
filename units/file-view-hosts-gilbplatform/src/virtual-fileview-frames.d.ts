// The module declaration the consumer's build supplies through the fileview-frames plugin, copied from the source app's vite-env.d.ts.
/** Where each sealed viewer frame's code is served (scripts/vite-plugin-fileview-frames.mjs). sha256 is null in dev. */
declare module "virtual:fileview-frames" {
  export const FRAMES: Record<
    string,
    {
      js: { url: string; sha256: string | null };
      assets: Record<string, { url: string; sha256: string | null }>;
      /** The one index file that lists the viewer's on-demand files, or null when it has none. */
      lazy: { url: string; sha256: string | null } | null;
    }
  >;
}
