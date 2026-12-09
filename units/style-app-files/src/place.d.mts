export function stylePlacePicker(options?: { button?: boolean }): object[];
export function stampHostElements(ts: any, code: string, file: string, relPath: string): { code: string; map: { version: number; sources: string[]; sourcesContent: string[]; names: string[]; mappings: string; file: string } } | null;
export function insertionMap(code: string, inserts: [number, string][], id: string): object;
export function clientScript(opts?: { button?: boolean }): string;
export const clientSource: string;
