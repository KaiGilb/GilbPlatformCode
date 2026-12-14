// Stands in for the consumer's build module `virtual:fileview-frames` so the unit's tests can load frameLoader.ts.
// Every test that needs frames mocks the module with vi.mock; this one has no viewer.
export const FRAMES: Record<string, { js: { url: string; sha256: string | null }; assets: Record<string, { url: string; sha256: string | null }>; lazy: { url: string; sha256: string | null } | null }> = {};
