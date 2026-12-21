// Brand colour CSS variables, generated from design-tokens.json (the single source).
// Used by tailwind.tokens.cjs (as a Tailwind base-layer plugin, so it runs at build time with no
// extra script) and by the unit tests. `color` sets the light palette on :root; `colorDark`, when
// present, is applied under `@media (prefers-color-scheme: dark)`. No JavaScript at runtime.

const KEYS = ['primary', 'primaryFg', 'bg', 'fg', 'muted', 'accent', 'success', 'danger']

/** '#2563eb' / '#26e' -> '37 99 235' (the channel form `rgb(var(--x) / <alpha>)` needs). */
function hexToChannels(hex) {
  let h = String(hex).replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`brand colour is not a hex value: ${hex}`)
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(' ')
}

function varsFor(palette) {
  const out = {}
  for (const k of KEYS) out[`--brand-${k}`] = hexToChannels(palette[k])
  return out
}

/** The rules for Tailwind's addBase(): a plain object. */
function brandBaseRules(brand) {
  const hasDark = !!brand.colorDark
  const rules = {
    ':root': { ...varsFor(brand.color), 'color-scheme': hasDark ? 'light dark' : 'light' },
  }
  if (hasDark) rules['@media (prefers-color-scheme: dark)'] = { ':root': varsFor(brand.colorDark) }
  return rules
}

/** The same rules as CSS text (for tests and for anyone who wants a static file). */
function brandCss(brand) {
  const block = (sel, decls, pad = '') =>
    `${pad}${sel} {\n${Object.entries(decls).map(([p, v]) => `${pad}  ${p}: ${v};`).join('\n')}\n${pad}}`
  const rules = brandBaseRules(brand)
  let css = block(':root', rules[':root'])
  const dark = rules['@media (prefers-color-scheme: dark)']
  if (dark) css += `\n@media (prefers-color-scheme: dark) {\n${block(':root', dark[':root'], '  ')}\n}`
  return css + '\n'
}

module.exports = { KEYS, hexToChannels, brandBaseRules, brandCss }
