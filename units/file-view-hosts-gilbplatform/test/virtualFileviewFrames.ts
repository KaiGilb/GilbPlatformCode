// Stands in for the consumer's build module `virtual:fileview-frames` (the fileview-frames plugin makes it in a real build). The tests here draw text and
// ask the host for bytes; none opens a frame, so the module holds no viewer.
export const FRAMES: Record<string, never> = {};
