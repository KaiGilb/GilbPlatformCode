// Two faults of large type in the site's own styles. Both are warnings: neither stops the build.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The tightest letter spacing that keeps letters apart at display sizes, in em. */
export const TIGHTEST = -0.04

const tooTight = (value) => {
  const found = /(-[0-9]*\.?[0-9]+)em(?![a-z])/.exec(value)
  return found && Number(found[1]) < TIGHTEST ? `${found[1]}em` : undefined
}
const why = (value) => `letter-spacing ${value} is tighter than ${TIGHTEST}em: large letters run into each other. Use ${TIGHTEST}em or looser.`

/** The rules of a style sheet, each with its own declarations and their lines. */
export function rulesOf(css) {
  // Comments and the insides of strings are blanked, with their line ends kept.
  const bare = css.replace(/\/\*[\s\S]*?\*\/|"(\\.|[^"\\\n])*"|'(\\.|[^'\\\n])*'/g, (part) => part.replace(/[^\n]/g, ' '))
  const rules = []
  const open = []
  let text = ''
  let line = 1
  let from = 1
  const declare = () => {
    const found = /^\s*(-{0,2}[a-zA-Z][\w-]*)\s*:([\s\S]*)$/.exec(text)
    if (found && open.length) open.at(-1).push({ name: found[1].toLowerCase(), value: found[2].trim().toLowerCase(), line: from })
    text = ''
  }
  for (const c of bare) {
    if (c === '\n') line++
    if (c === '{') {
      open.push([])
      text = ''
    } else if (c === '}') {
      declare()
      const rule = open.pop()
      if (rule?.length) rules.push(rule)
    } else if (c === ';') declare()
    else {
      if (!text.trim() && c.trim()) from = line
      text += c
    }
  }
  return rules
}

/** What one style sheet of the site's own does wrong. */
export function cssWarnings(css, file) {
  const found = []
  for (const rule of rulesOf(css)) {
    const order = rule.findLast((d) => d.name === 'paint-order')?.value ?? ''
    for (const { name, value, line } of rule) {
      const tight = name === 'letter-spacing' && tooTight(value)
      if (tight) found.push({ line, text: `${file}:${line}: ${why(tight)}` })
      const stroke = (name === '-webkit-text-stroke' || name === '-webkit-text-stroke-width') && !/^(0(px|em|rem)?(\s|$)|none|initial|unset)/.test(value)
      // "stroke" alone and "stroke fill" both paint the fill over the line.
      if (stroke && !order.startsWith('stroke')) {
        found.push({ line, text: `${file}:${line}: ${name} without "paint-order: stroke fill" shows the lines inside the letters of a variable font. Fill the letters with the colour of the ground and set "paint-order: stroke fill" in the same rule.` })
      }
    }
  }
  return found.sort((a, b) => a.line - b.line).map((w) => w.text)
}

/** The site's own styles under app/, and brand.font.display.letterSpacing. */
export function typeWarnings(root) {
  const found = []
  const tokensFile = join(root, 'design-tokens.json')
  if (existsSync(tokensFile)) {
    const text = readFileSync(tokensFile, 'utf8')
    const spacing = JSON.parse(text).brand?.font?.display?.letterSpacing
    const tight = spacing && tooTight(spacing)
    if (tight) {
      const line = text.slice(0, text.search(/"letterSpacing"/)).split('\n').length
      found.push(`design-tokens.json:${line}: font.display.${why(tight)}`)
    }
  }
  const app = join(root, 'app')
  if (existsSync(app)) {
    for (const file of readdirSync(app, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).sort()) {
      if (file.endsWith('.css') && !file.startsWith('generated/')) found.push(...cssWarnings(readFileSync(join(app, file), 'utf8'), `app/${file}`))
    }
  }
  return found
}
