// Stands in for the consumer's build module `virtual:fileview-frames` (the fileview-frames plugin makes it in a real build).
// It names the six viewers, each with the one code file the source app's dev server served at `/@fileview/<viewer>.js`, so the tests
// that count which viewer's files were asked for see an address per viewer. No file at these addresses exists.
type Entry = { js: { url: string; sha256: string | null }; assets: Record<string, { url: string; sha256: string | null }>; lazy: { url: string; sha256: string | null } | null };
const viewer = (name: string): Entry => ({ js: { url: `/app/@fileview/${name}.js`, sha256: null }, assets: {}, lazy: null });
export const FRAMES: Record<string, Entry> = Object.fromEntries(["markdown", "svg", "pdf", "word", "excel", "powerpoint"].map((n) => [n, viewer(n)]));
