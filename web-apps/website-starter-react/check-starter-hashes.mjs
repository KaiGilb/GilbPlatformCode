// For maintainers of the starter (not part of what a person receives in site/).
// G7 compares a site's files with these hashes of the starter's own. Run after changing a sample:
//   node check-starter-hashes.mjs          fails when the list is out of date
//   node check-starter-hashes.mjs --write  rewrites it
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashFile } from './site/scripts/gates/made-yours.mjs'

const site = join(dirname(fileURLToPath(import.meta.url)), 'site')
const list = join(site, 'scripts/gates/starter-hashes.json')
const samples = [
  'public/logo.svg',
  'pictures/sample-hills.jpg',
  'pictures/sample-lake.jpg',
  'pictures/sample-rooftops.jpg',
  'pictures/sample-forest.jpg',
  'content/index.mdx',
  'content/about.md',
  'content/services/index.mdx',
  'content/services/example-service.md',
  'content/contact/index.mdx',
  'content/blog/welcome.md',
  'content/blog/index.md',
  'content/blog/a-day-by-the-water.md',
  'content/blog/planning-a-small-project.mdx',
]
const next = `${JSON.stringify({ brandName: 'Sample Studio', files: Object.fromEntries(samples.map((f) => [f, hashFile(join(site, f))])) }, null, 2)}\n`
if (process.argv.includes('--write')) writeFileSync(list, next)
else if (readFileSync(list, 'utf8') !== next) {
  console.error('starter-hashes.json is out of date. Run: node check-starter-hashes.mjs --write')
  process.exit(1)
}
