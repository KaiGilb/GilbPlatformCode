// App config — surfaces the per-site brand IDENTITY (name / logo / tagline) to the UI.
// Single source: design-tokens.json → brand.identity. Components read it via useAppConfig().brand.
// (Colors/fonts/radius from the same file flow separately through the Tailwind preset.)
import tokens from './design-tokens.json'

export default defineAppConfig({
  brand: tokens.brand.identity,

  // The header menu, as data (@kaigilb/gilbwebsitecode-section-menu, packed in vendor/; source: web-units/section-menu in GilbPlatformCode).
  // Every site keeps this section menu as its header menu, on desktop and on phones (AGENTS.md 8.1c).
  // Do not replace it with a row of links. `npm run build` fails (MENU_GATE_01) naming each page that lost it.
  // The one exception: the site's owner asked for a different menu in their own words; then set `ownerMenu`
  // (inside sectionMenu) to those words and the date. Never set it on your own judgement.
  // List only pages that are built (a missing page is left out, not marked). A section's `links` are its pages,
  // previewed on hover; `cta` sits at the panel's foot.
  sectionMenu: {
    sections: [
      { id: 'home', label: 'Home', to: '/' },
      {
        id: 'services',
        label: 'Services',
        description: 'What we do.',
        to: '/services',
        links: [
          { id: 'services.all', label: 'All services', description: 'Every service, on one page.', to: '/services' },
          { id: 'services.example', label: 'Example service', description: 'The starter\'s sample service page.', to: '/services/example-service' },
        ],
      },
      { id: 'blog', label: 'Blog', description: 'News and articles.', to: '/blog' },
      { id: 'about', label: 'About', description: 'Who we are.', to: '/about' },
    ],
    cta: { label: 'Contact us', to: '/contact' },
  },
})
