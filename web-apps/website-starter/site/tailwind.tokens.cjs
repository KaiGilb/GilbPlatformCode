// Tailwind PRESET — reads design-tokens.json and exposes brand tokens as Tailwind utilities.
// This is the single binding point between the JSON source-of-truth and the CSS.
// Rebranding a site replaces design-tokens.json; this preset stays the same.
// Components reference utilities only (bg-brand-primary, text-brand-fg) — never raw hex.

const fs = require('node:fs')
const path = require('node:path')

const plugin = require('tailwindcss/plugin')
const { brandBaseRules } = require('./scripts/brand-vars.cjs')

const tokens = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'design-tokens.json'), 'utf8'),
).brand

// Colours are CSS variables (`--brand-<key>`, as "r g b" channels) so they can switch with
// `prefers-color-scheme` and still take opacity modifiers (`bg-brand-primary/10`). The variables are
// written from design-tokens.json by the plugin below: `color` on :root, `colorDark` (optional) in a
// dark media block. Raw hex stays available to non-Tailwind code (workers/brand-email.ts, OG cards).

/** @type {import('tailwindcss').Config} */
module.exports = {
  plugins: [plugin(({ addBase }) => addBase(brandBaseRules(tokens)))],
  theme: {
    screens: tokens.breakpoints,
    extend: {
      colors: {
        brand: {
          primary: 'rgb(var(--brand-primary) / <alpha-value>)',
          primaryFg: 'rgb(var(--brand-primaryFg) / <alpha-value>)',
          bg: 'rgb(var(--brand-bg) / <alpha-value>)',
          fg: 'rgb(var(--brand-fg) / <alpha-value>)',
          muted: 'rgb(var(--brand-muted) / <alpha-value>)',
          accent: 'rgb(var(--brand-accent) / <alpha-value>)',
          success: 'rgb(var(--brand-success) / <alpha-value>)',
          danger: 'rgb(var(--brand-danger) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: tokens.font.sans.split(',').map((s) => s.trim()),
        serif: tokens.font.serif.split(',').map((s) => s.trim()),
      },
      borderRadius: {
        sm: tokens.radius.sm,
        md: tokens.radius.md,
        lg: tokens.radius.lg,
      },
      boxShadow: {
        sm: tokens.shadow.sm,
        md: tokens.shadow.md,
        lg: tokens.shadow.lg,
      },
      transitionDuration: {
        fast: tokens.motion.fast.replace('ms', ''),
        DEFAULT: tokens.motion.base.replace('ms', ''),
        slow: tokens.motion.slow.replace('ms', ''),
      },
      lineHeight: {
        body: String(tokens.type.lineHeight),
      },
    },
  },
}
