export function frontmatter(text: string, file: string): { meta: any; body: string }
export function readContent(root: string): { file: string; meta: any; body: string }[]
export function readWords(root: string): Record<string, any>
export function readConfig(root: string): Promise<any>
export function loadSite(root: string, options: { locales: string[]; drafts?: boolean }): any
