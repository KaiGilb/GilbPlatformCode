// Lighthouse-CI config — the ≥95 validation harness for the starter.
//
// DEFERRED VALIDATION (Key-Assumption #1): Nuxt SSG ships the Vue runtime, so an UNTUNED
// content-only baseline sits ~87%. The ≥95 Goal is achievable but NOT automatic — it requires
// lazy hydration (nuxt-delay-hydration / <Lazy…>, already wired) + @nuxt/image tuning, validated
// empirically on a REAL marketing site with real content. Run:
//
//   npm run build        # build the static site
//   npm run lighthouse   # serves dist/ and asserts the four category scores
//
// On the empty starter the scores are indicative only. Treat ≥95 as confirmed ONLY after a
// real content site clears it.
//
// LOCAL vs CI: this file is the local `npm run lighthouse` config. Local Perf stays a HARD error (a developer's
// own machine is deterministic enough to trust the score). URLs use trailing slashes to match the
// static dist directory layout (`/about` → dist/about/index.html) and reference only routes that
// actually exist in the starter.

module.exports = {
  ci: {
    collect: {
      staticDistDir: './dist',
      url: [
        'http://localhost/',
        'http://localhost/blog/',
        'http://localhost/blog/hello-world/',
        'http://localhost/about/',
        'http://localhost/services/',
        'http://localhost/contact/',
      ],
      numberOfRuns: 3,
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: 0.95 }],
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'categories:best-practices': ['error', { minScore: 0.95 }],
        'categories:seo': ['error', { minScore: 0.95 }],
      },
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
}
