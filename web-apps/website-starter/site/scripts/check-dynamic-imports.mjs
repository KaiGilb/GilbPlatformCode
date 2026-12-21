#!/usr/bin/env node
// F18 guard — dynamic-import discipline.
//
// A trial run (F18) found that lib/llm.ts dynamic-imports `@anthropic-ai/sdk`
// but the package was never added to package.json dependencies, so the first
// real run died with "Cannot find package". A dynamic `import()` hides the
// dependency from static install tooling, so it must be declared explicitly.
//
// This walker scans scripts/autoblog/lib/** for dynamic imports of BARE package
// names and fails the build if any is not declared in package.json
// dependencies / optionalDependencies. Relative imports ('./x', '../x') and
// node: builtins are ignored.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const SCAN_DIR = resolve(REPO_ROOT, 'scripts', 'autoblog', 'lib')

// Match dynamic import('...') / import("...") with a string-literal specifier.
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...walk(full))
    else if (/\.(ts|mts|js|mjs)$/.test(entry)) out.push(full)
  }
  return out
}

// A bare specifier names a package: not relative ('.'), not absolute ('/'),
// not a node: builtin. Scoped names keep the first two segments (@scope/name);
// unscoped names keep the first segment (name, dropping subpath imports).
function barePackageName(spec) {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) return null
  const parts = spec.split('/')
  if (spec.startsWith('@')) return parts.slice(0, 2).join('/')
  return parts[0]
}

const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf-8'))
const declared = new Set([
  ...Object.keys(pkg.dependencies ?? {}),
  ...Object.keys(pkg.optionalDependencies ?? {}),
])

const violations = []
const seen = new Set()

for (const file of walk(SCAN_DIR)) {
  const src = readFileSync(file, 'utf-8')
  let m
  while ((m = DYNAMIC_IMPORT_RE.exec(src)) !== null) {
    const name = barePackageName(m[2])
    if (name === null) continue
    seen.add(name)
    if (!declared.has(name)) {
      violations.push({ file: file.replace(REPO_ROOT + '/', ''), pkg: name })
    }
  }
}

if (violations.length > 0) {
  console.error('check:dynamic-imports FAILED — undeclared dynamic-import package(s):')
  for (const v of violations) {
    console.error(`  - ${v.pkg}  (imported in ${v.file})  is not in package.json dependencies/optionalDependencies`)
  }
  console.error('\nFix: add the package to "dependencies" in package.json (F18 — alias/dependency drift guard).')
  process.exit(1)
}

console.log(
  `check:dynamic-imports OK — ${seen.size} bare dynamic-import package(s) scanned, all declared: ` +
  `${[...seen].sort().join(', ') || '(none)'}`,
)
