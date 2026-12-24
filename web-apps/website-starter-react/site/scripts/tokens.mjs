// design-tokens.json -> app/generated/tokens.css (Tailwind 4 theme, dark mode, part variables).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readTokens } from './lib/env.mjs'
import { fontFaces, headingWeight } from './lib/fonts.mjs'

const KEYS = ['primary', 'primaryFg', 'bg', 'fg', 'muted', 'accent', 'success', 'danger']
const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

function palette(colors, label) {
  for (const key of KEYS) {
    if (!HEX.test(colors[key] ?? '')) throw new Error(`design-tokens.json: ${label}.${key} must be a hex color.`)
  }
  const accentFg = colors.accentFg ?? onColor(colors.accent)
  if (!HEX.test(accentFg)) throw new Error(`design-tokens.json: ${label}.accentFg must be a hex color.`)
  return [...KEYS.map((key) => `  --brand-${key}: ${colors[key]};`), `  --brand-accentFg: ${accentFg};`, ...fields(colors, label)].join('\n')
}

/**
 * The colour fields of one palette, such as the ground of a photo: name -> "#hex", or { color, text }.
 * text is a hex value or a colour's token name. Each is checked here.
 */
export function colorFields(colors, label) {
  return Object.entries(colors.fields ?? {}).map(([name, value]) => {
    const at = `design-tokens.json: ${label}.fields.${name}`
    if (!/^[a-z][a-z0-9-]*$/.test(name) || name.endsWith('-text')) throw new Error(`${at}: a name is small letters, digits and hyphens, and does not end in -text.`)
    const { color, text, ...rest } = typeof value === 'string' ? { color: value } : value ?? {}
    if (!HEX.test(color ?? '') || Object.keys(rest).length) throw new Error(`${at} must be a hex color, or { "color": "#...", "text": "#..." }.`)
    if (text !== undefined && !HEX.test(text) && ![...KEYS, 'accentFg'].includes(text)) throw new Error(`${at}.text must be a hex color or a color's name such as fg.`)
    return { name, color, text }
  })
}

const fields = (colors, label) =>
  colorFields(colors, label).flatMap(({ name, color, text }) => [
    `  --brand-field-${name}: ${color};`,
    ...(text ? [`  --brand-field-${name}-text: ${text.startsWith('#') ? text : `var(--brand-${text})`};`] : []),
  ])

/** Black or white, whichever reads better on the color: for a brand file that names no accentFg. */
export function onColor(hex) {
  const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff'
}

const corner = (value) => (/^0+$/.test(value) ? '0px' : value)

/** The display face's own settings, as the parts and the large headings read them. All optional. */
function display({ display: set }) {
  if (set === undefined) return { root: '', base: '' }
  const number = (key, low, high) => {
    const value = set[key]
    if (value !== undefined && !(typeof value === 'number' && value >= low && value <= high)) throw new Error(`design-tokens.json: brand.font.display.${key} must be a number from ${low} to ${high}.`)
    return value
  }
  const unknown = Object.keys(set).find((key) => !['weight', 'letterSpacing', 'lineHeight', 'capitals', 'variation', 'widthPerLetter'].includes(key))
  if (unknown) throw new Error(`design-tokens.json: brand.font.display has no "${unknown}".`)
  const spacing = set.letterSpacing
  if (spacing !== undefined && !/^(-?[0-9]*\.?[0-9]+(em|px|rem)|0|normal)$/.test(spacing)) throw new Error('design-tokens.json: brand.font.display.letterSpacing must be like "-0.03em".')
  if (set.capitals !== undefined && typeof set.capitals !== 'boolean') throw new Error('design-tokens.json: brand.font.display.capitals must be true or false.')
  const weight = number('weight', 100, 900)
  const leading = number('lineHeight', 0.7, 2)
  const width = number('widthPerLetter', 0.2, 1.5)
  const uppercase = set.capitals === undefined ? undefined : set.capitals ? 'uppercase' : 'none'
  const lines = (pairs) => pairs.filter(([, value]) => value !== undefined).map(([name, value]) => `  ${name}: ${value};`).join('\n')
  const root = lines([['--gw-display-weight', weight], ['--gw-display-tracking', spacing], ['--gw-display-leading', leading], ['--gw-display-case', uppercase], ['--gw-display-em', width]])
  const headings = lines([['letter-spacing', spacing], ['text-transform', uppercase]])
  return { root: root && `\n${root}`, base: headings && `\n@layer base {\nh1,\nh2,\nh3:not(.post h3) {\n${headings}\n}\n}\n` }
}

/** @param {any} tokens @param {{ root?: string, open?: (path: string) => any }} [options] */
export function tokensCss({ brand }, { root = process.cwd(), open } = {}) {
  for (const key of ['identity', 'color', 'font', 'type', 'radius', 'shadow', 'motion', 'breakpoints']) {
    if (!brand?.[key]) throw new Error(`design-tokens.json: brand.${key} is missing.`)
  }
  const { font, type, radius, shadow, motion, breakpoints } = brand
  const base = type.baseSize
  const shown = display(font)
  const faces = fontFaces(font, { root, open })
  const sans = faces.stack(font.sans)
  const heading = faces.stack(font.heading ?? font.sans)
  // Sizes above the base grow by the ratio; line height tightens as text grows.
  const scale = [['sm', -1], ['base', 0], ['lg', 1], ['xl', 2], ['2xl', 3], ['3xl', 4], ['4xl', 5], ['5xl', 6], ['6xl', 7], ['7xl', 8], ['8xl', 9], ['9xl', 10]]
    .map(([name, step]) => {
      const size = step === 0 ? base : `calc(${base} * ${Number((type.scaleRatio ** step).toFixed(4))})`
      const line = step <= 1 ? type.lineHeight : Math.max(1.1, Number((type.lineHeight - step * 0.1).toFixed(2)))
      return `  --text-${name}: ${size};\n  --text-${name}--line-height: ${line};`
    })
    .join('\n')
  const theme = [
    ...[...KEYS, 'accentFg'].map((key) => `  --color-brand-${key}: var(--brand-${key});`),
    `  --font-sans: ${sans};`,
    `  --font-serif: ${faces.stack(font.serif)};`,
    `  --font-heading: ${heading};`,
    ...['sm', 'md', 'lg'].map((s) => `  --radius-${s}: ${radius[s]};`),
    ...['sm', 'md', 'lg'].map((s) => `  --shadow-${s}: ${shadow[s]};`),
    ...['sm', 'md', 'lg', 'xl'].map((s) => `  --breakpoint-${s}: ${breakpoints[s]};`),
    `  --default-transition-duration: ${motion.base};`,
    `  --leading-body: ${type.lineHeight};`,
    `  --spacing: ${0.25 * (brand.spacingScale ?? 1)}rem;`,
    scale,
  ].join('\n')
  const dark = brand.colorDark
    ? `\n@media (prefers-color-scheme: dark) {\n:root {\n${palette(brand.colorDark, 'colorDark')}\n}\n}\n`
    : ''
  return `/* Generated by scripts/tokens.mjs from design-tokens.json. Do not edit. */
${faces.css}

@theme inline {
${theme}
}

:root {
  color-scheme: ${brand.colorDark ? 'light dark' : 'light'};
${palette(brand.color, 'color')}
  --brand-font-body: ${sans};
  --brand-font-heading: ${heading};
  --brand-motion-fast: ${motion.fast};
  --brand-motion-base: ${motion.base};
  --brand-motion-slow: ${motion.slow};
  --site-block-fg: var(--brand-fg);
  --site-block-muted: var(--brand-muted);
  --site-block-bg: var(--brand-bg);
  --site-block-accent: var(--brand-primary);
  --site-block-on-accent: var(--brand-primaryFg);
  --site-block-focus: var(--brand-primary);
  --site-block-field-border: var(--brand-muted);
  --site-block-success: var(--brand-success);
  --site-block-danger: var(--brand-danger);
  --site-block-placeholder: color-mix(in srgb, var(--brand-muted) 70%, transparent);
  --site-block-radius: ${corner(radius.md)};
  --site-block-radius-lg: ${corner(radius.lg)};
  --site-block-motion: ${motion.base};
  --site-block-heading-font: ${heading};
  --site-block-heading-weight: ${headingWeight(font)};${shown.root}
}
${dark}${shown.base}`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd()
  mkdirSync(join(root, 'app/generated'), { recursive: true })
  writeFileSync(join(root, 'app/generated/tokens.css'), tokensCss(readTokens(root), { root }))
}
