// A copy of the site's code with everything an owner changes replaced by the tests' own: pages,
// pictures, words, colors, logo, settings, sections, islands and styles. So the builds in the tests
// pass or fail on the starter's code, whatever your site holds.
import { execFileSync } from 'node:child_process'
import { cpSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import sharp from 'sharp'
import { scratch, SITE, writeFiles } from '../helpers'
import { fixtureTokens } from './tokens'

const CODE = ['app', 'functions', 'scripts', 'workers', 'package.json', 'tsconfig.json', 'react-router.config.ts', 'vite.config.ts', 'vite.browser.config.ts', 'vite.shared.mjs']
const OWNERS = ['app/sections', 'app/islands', 'app/styles/site.css', 'app/generated']
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#2563eb"/></svg>'

export interface FixtureSite {
  menu?: { label: string; to: string }[]
  /** site.config.ts, instead of test/fixtures/site.config.ts. */
  config?: string
  tokens?: object
}

export async function fixtureSite(name: string, { menu = [{ label: 'Home', to: '/' }], config, tokens = fixtureTokens }: FixtureSite = {}): Promise<string> {
  const copy = scratch(name)
  const owners = (path: string) => OWNERS.includes(relative(SITE, path).replaceAll('\\', '/'))
  for (const entry of CODE) cpSync(join(SITE, entry), join(copy, entry), { recursive: true, filter: (from) => !owners(from) })
  const fixtures = join(SITE, 'test/fixtures')
  cpSync(join(fixtures, 'enhance'), join(copy, 'app/enhance'), { recursive: true })
  cpSync(join(fixtures, 'islands'), join(copy, 'app/islands'), { recursive: true })
  cpSync(join(fixtures, 'sections'), join(copy, 'app/sections'), { recursive: true })
  // Adding these files is all it takes to make the pages.
  cpSync(join(fixtures, 'content'), join(copy, 'content'), { recursive: true })
  const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#336699' } }).jpeg().toBuffer()
  const words = JSON.parse(readFileSync(join(fixtures, 'words/en.json'), 'utf8'))
  writeFiles(copy, {
    'pictures/fixture-wide.jpg': await picture(1600, 800),
    'pictures/fixture-tall.jpg': await picture(600, 800),
    'words/en.json': JSON.stringify({ ...words, menu, menuCta: undefined }),
    'design-tokens.json': JSON.stringify(tokens),
    'site.config.ts': config ?? readFileSync(join(fixtures, 'site.config.ts'), 'utf8'),
    'public/logo.svg': LOGO,
    'app/styles/site.css': '',
  })
  return copy
}

/** Builds the copy as `npm run build` does, and gives what it printed. */
export function build(copy: string): string {
  // Vitest sets NODE_ENV=test; the build must be the production one.
  const env = { ...process.env, NODE_ENV: 'production', SITE_URL: 'https://example.com', TURNSTILE_SITE_KEY: '', PREVIEW_LOCK_BUILD: '' }
  return execFileSync('npm', ['run', 'build'], { cwd: copy, env, stdio: 'pipe', encoding: 'utf8' })
}
