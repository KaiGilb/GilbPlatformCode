import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const SITE = join(import.meta.dirname, '..')

/** A new empty folder under test/.tmp (git-ignored). */
export function scratch(name: string): string {
  mkdirSync(join(SITE, 'test/.tmp'), { recursive: true })
  return mkdtempSync(join(SITE, 'test/.tmp', `${name}-`))
}

export function writeFiles(dir: string, files: Record<string, string | Buffer>): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), content)
  }
}
