// A page holds only the styles of the blocks that are on it. A "block" is a style sheet of a part in
// node_modules/@kaigilb, or one of the site's own in app/styles/blocks/. Its CSS is kept out of the
// site's one stylesheet, and the finishing step puts the whole sheet into each page that has one of
// its classes, the part's data-enhance name, or a script that imports it. Never single rules.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { transform } from 'lightningcss'

const PART = /[\\/]node_modules[\\/]@kaigilb[\\/][^?]*\.css$/
const OWN = /[\\/]app[\\/]styles[\\/]blocks[\\/][^?]*\.css$/
export const isBlockSheet = (id) => PART.test(id) || OWN.test(id)

// The browsers the minifier writes for. Without them it folds animation-timeline into the animation
// shorthand, which no browser reads there, and the movement on scroll is lost.
const TARGETS = { chrome: 111 << 16, safari: (16 << 16) | (4 << 8), firefox: 128 << 16 }

/** For the page build: the sheets are left out of it (they are added page by page). Dev keeps them. */
export function blockStylesPlugin() {
  return {
    name: 'block-styles',
    apply: 'build',
    enforce: 'pre',
    load: (id) => (isBlockSheet(id.split('?')[0]) ? '' : null),
  }
}

/** Splits a selector list at its own commas, not those inside brackets. */
function selectorsIn(list) {
  const found = ['']
  let depth = 0
  for (const c of list) {
    if (c === '(') depth++
    if (c === ')') depth--
    if (c === ',' && !depth) found.push('')
    else found[found.length - 1] += c
  }
  return found
}

/**
 * The classes a sheet's selectors start with: the block's root classes, and those its styles hang on.
 * A class further along (`.post > .prose-p`) does not put the sheet on a page.
 */
export function classesOf(css) {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '""')
  const names = new Set()
  for (const [, list] of bare.matchAll(/([^{};]+)\{/g)) {
    if (list.trim().startsWith('@')) continue
    for (const selector of selectorsIn(list)) {
      const name = /\.(-?[_a-zA-Z][\w-]*)/.exec(selector)?.[1]
      if (name) names.add(name)
    }
  }
  return names
}

function sheetsIn(dir, part) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.endsWith('.css'))
    .sort()
    .map((file) => {
      const path = join(dir, file)
      const source = readFileSync(path)
      const css = transform({ filename: file, code: source, minify: true, targets: TARGETS }).code.toString()
      return { id: path, name: part ?? file.slice(0, -4), css, classes: classesOf(source.toString()) }
    })
}

/** Every block sheet of the site, in a fixed order: the parts first, then the site's own. */
export function blockSheets(root) {
  const manifest = join(root, 'package.json')
  const { dependencies = {} } = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {}
  const parts = Object.keys(dependencies)
    .filter((name) => name.startsWith('@kaigilb/'))
    .sort()
    .flatMap((name) => {
      // A test copy of the site has no node_modules of its own: look upwards, as Node does.
      let dir = root
      while (!existsSync(join(dir, 'node_modules', name)) && join(dir, '..') !== dir) dir = join(dir, '..')
      return sheetsIn(join(dir, 'node_modules', name, 'src'), name.replace(/^@kaigilb\/gilbwebsitecode-react-/, ''))
    })
  return [...parts, ...sheetsIn(join(root, 'app/styles/blocks'))]
}

/**
 * @param {{ classes: Set<string>, names: Set<string>, scriptSheets?: Set<string> }} page classes of its
 *   elements, its data-enhance and data-island names, and sheets its scripts import
 */
export function sheetsFor(sheets, { classes, names, scriptSheets = new Set() }) {
  return sheets.filter((sheet) => names.has(sheet.name) || scriptSheets.has(sheet.id) || [...sheet.classes].some((c) => classes.has(c)))
}

export function classesOnPage(root) {
  const classes = new Set()
  for (const element of root.querySelectorAll('[class]')) for (const name of element.getAttribute('class').split(/\s+/)) if (name) classes.add(name)
  return classes
}

/** For the script build: which block sheets each part's script reaches, written beside the scripts. */
export function scriptStylesPlugin() {
  return {
    name: 'script-styles',
    generateBundle(_, bundle) {
      const found = {}
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || !chunk.isEntry || !chunk.facadeModuleId) continue
        const seen = new Set()
        const visit = (id) => {
          if (seen.has(id)) return
          seen.add(id)
          const info = this.getModuleInfo(id)
          for (const next of [...(info?.importedIds ?? []), ...(info?.dynamicallyImportedIds ?? [])]) visit(next)
        }
        visit(chunk.facadeModuleId)
        found[chunk.name] = [...seen].map((id) => id.split('?')[0]).filter(isBlockSheet)
      }
      this.emitFile({ type: 'asset', fileName: 'block-styles.json', source: JSON.stringify(found) })
    },
  }
}
