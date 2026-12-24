export const WIDTH: number
export const HEIGHT: number
export function cardFonts(root: string, font: any): { title: any[]; text: any[]; files: string[]; weight: number; note?: string }
export function widthOf(fonts: any[], text: string, size: number): number
export function fitTitle(fonts: any[], title: string, width?: number): { size: number; lines: string[] }
export function drawCard(input: any): Promise<Buffer>
export function buildCards(root?: string): Promise<{ drawn: number; cards: number; note?: string }>
