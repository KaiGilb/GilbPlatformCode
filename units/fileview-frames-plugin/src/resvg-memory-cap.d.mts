export const RESVG_MEMORY_MAX_PAGES: number;
export function capMemory(wasmBytes: Uint8Array | ArrayBuffer, maxPages: number): Uint8Array;
export function memoryOf(wasmBytes: Uint8Array): { flag: number; min: number; max: number | null };
export function sections(wasmBytes: Uint8Array): { id: number; start: number; bodyStart: number; end: number }[];
export function modificationNotice(pages?: number): string;
export function capMemorySource(): string;
