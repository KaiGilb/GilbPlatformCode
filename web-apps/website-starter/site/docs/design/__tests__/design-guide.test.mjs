import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const guidePath = join(root, 'docs/design/DESIGN-GUIDE.md')

test('the design guide exists and has its ten numbered steps', () => {
  assert.ok(existsSync(guidePath), 'docs/design/DESIGN-GUIDE.md is missing')
  const steps = readFileSync(guidePath, 'utf8').match(/^## \d+\. /gm) ?? []
  assert.equal(steps.length, 10)
  steps.forEach((s, i) => assert.equal(s.trim(), `## ${i + 1}.`))
})

test('AGENTS.md section 8.5 points to the guide', () => {
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8')
  const start = agents.indexOf('### 8.5 Design authority')
  assert.notEqual(start, -1, 'section 8.5 is missing')
  const rest = agents.slice(start + 5)
  const end = rest.search(/^#{1,3} |^---$/m)
  const section = end === -1 ? rest : rest.slice(0, end)
  assert.ok(section.includes('docs/design/DESIGN-GUIDE.md'))
})

test('every tools/ path the guide names in backticks exists', () => {
  if (!existsSync(guidePath)) assert.fail('guide is missing')
  const text = readFileSync(guidePath, 'utf8')
  const spans = [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1])
  const paths = spans.flatMap((sp) => sp.match(/\btools\/[\w./-]*\w/g) ?? [])
  assert.ok(paths.length > 0, 'expected the guide to name at least one tools/ path')
  for (const p of paths) assert.ok(existsSync(join(root, p)), `missing: ${p}`)
})
