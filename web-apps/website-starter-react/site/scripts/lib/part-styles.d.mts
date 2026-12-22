export function isBlockSheet(id: string): boolean
export function blockStylesPlugin(): any
export function scriptStylesPlugin(): any
export function classesOf(css: string): Set<string>
export function blockSheets(root: string): { id: string; name: string; css: string; classes: Set<string> }[]
export function sheetsFor(sheets: any[], page: { classes: Set<string>; names: Set<string>; scriptSheets?: Set<string> }): any[]
export function classesOnPage(root: any): Set<string>
