import type { Config } from 'tailwindcss'
// eslint-disable-next-line @typescript-eslint/no-var-requires
const brandPreset = require('./tailwind.tokens.cjs')

export default <Partial<Config>>{
  presets: [brandPreset],
  content: [
    './components/**/*.{vue,js,ts}',
    './layouts/**/*.vue',
    './pages/**/*.vue',
    './app.vue',
    './content/**/*.md',
  ],
  theme: {
    extend: {
      // Rendered markdown (`prose prose-brand`): a real type scale, list/link/quote styling and a readable
      // measure, all from the brand tokens (colors.brand.*, borderRadius, fontFamily) via the preset.
      // Colours are the brand CSS variables (rgb(var(--brand-*))), which switch with prefers-color-scheme
      // when design-tokens.json has `colorDark`, so the prose follows the page in both schemes. No
      // `prose-invert` is needed. Alpha tints use `rgb(var(--brand-x) / a)`, never hex + suffix.
      typography: ({ theme }: { theme: (path: string) => string }) => ({
        brand: {
          css: {
            '--tw-prose-body': theme('colors.brand.fg'),
            '--tw-prose-headings': theme('colors.brand.fg'),
            '--tw-prose-lead': theme('colors.brand.muted'),
            '--tw-prose-links': theme('colors.brand.primary'),
            '--tw-prose-bold': theme('colors.brand.fg'),
            '--tw-prose-counters': theme('colors.brand.muted'),
            '--tw-prose-bullets': theme('colors.brand.accent'),
            '--tw-prose-hr': 'rgb(var(--brand-muted) / 0.2)',
            '--tw-prose-quotes': theme('colors.brand.fg'),
            '--tw-prose-quote-borders': theme('colors.brand.accent'),
            '--tw-prose-captions': theme('colors.brand.muted'),
            '--tw-prose-code': theme('colors.brand.fg'),
            '--tw-prose-pre-code': theme('colors.brand.fg'),
            '--tw-prose-pre-bg': 'rgb(var(--brand-primary) / 0.05)',
            '--tw-prose-th-borders': 'rgb(var(--brand-muted) / 0.33)',
            '--tw-prose-td-borders': 'rgb(var(--brand-muted) / 0.2)',
            maxWidth: '70ch',
            fontSize: '1.0625rem',
            lineHeight: '1.7',
            p: { marginTop: '1.25em', marginBottom: '1.25em' },
            a: { textDecorationThickness: '1px', textUnderlineOffset: '3px', fontWeight: '500' },
            h1: { fontSize: '2.5em', fontWeight: '700', lineHeight: '1.1', letterSpacing: '-0.02em', marginBottom: '0.6em' },
            h2: { fontSize: '1.75em', fontWeight: '700', lineHeight: '1.2', letterSpacing: '-0.01em', marginTop: '2.2em', marginBottom: '0.7em' },
            h3: { fontSize: '1.3em', fontWeight: '600', lineHeight: '1.3', marginTop: '1.8em', marginBottom: '0.5em' },
            h4: { fontSize: '1.1em', fontWeight: '600', marginTop: '1.5em', marginBottom: '0.4em' },
            'ul, ol': { paddingLeft: '1.5em', marginTop: '1.25em', marginBottom: '1.25em' },
            li: { marginTop: '0.4em', marginBottom: '0.4em' },
            'blockquote p:first-of-type::before': { content: 'none' },
            'blockquote p:last-of-type::after': { content: 'none' },
            // Nuxt Content wraps every heading in an anchor link: keep it heading-coloured, not link-coloured.
            'h1 a, h2 a, h3 a, h4 a': { color: 'inherit', textDecoration: 'none', fontWeight: 'inherit' },
            // the plugin adds literal backticks around inline code; markdown already marked it as code
            'code::before': { content: 'none' },
            'code::after': { content: 'none' },
            code: { fontWeight: '500' },
            blockquote: { fontStyle: 'normal', fontWeight: '400', quotes: 'none' },
          },
        },
      }),
    },
  },
  plugins: [require('@tailwindcss/typography')],
}
