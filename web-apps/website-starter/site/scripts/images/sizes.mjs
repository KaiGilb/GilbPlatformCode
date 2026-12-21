// @nuxt/image `sizes` syntax check (pure; shared by the runtime plugin and the tests).
//
// @nuxt/image (1.x and 2.x) does NOT read the HTML `sizes` attribute. Its own parser
// (node_modules/@nuxt/image/dist/runtime/utils/index.js, parseSizes) wants `breakpoint:size`
// pairs such as "sm:100vw md:50vw lg:800px". Any token without a colon, such as the
// standard-HTML "100vw", is filed under the breakpoint "1px", which makes a 1 px wide image
// (2 px at density 2). So only a string made entirely of `breakpoint:size` pairs is valid.

const PAIR = /^[\w-]+:\d+(?:px|vw)?$/

export function isNuxtImageSizes(sizes) {
  if (typeof sizes !== 'string') return true // object form, or unset: not our concern
  const tokens = sizes.split(/[\s,]+/).filter(Boolean)
  return tokens.every((t) => PAIR.test(t))
}
