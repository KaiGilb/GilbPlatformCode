// Languages, share picture and contact form. Brand values (name, logo, colors) are in
// design-tokens.json; the menu and every fixed word are in words/<code>.json.

// The first is the main language, at "/". Each other one is at "/<code>/", with its pages in
// content/<code>/ and its words in words/<code>.json. English ('en') and Norwegian ('nb') are here.
export const locales: string[] = ['en']

// Your own share picture for the whole site: a file in public/ such as '/share.png' (1200 by 630).
// Empty: the build draws a card for each page from the brand.
// off: true = no share pictures on the whole site: none is drawn or named, also not a page's `image:`.
export const shareCard = { off: false, path: '', alt: '' }

// Pictures in blog posts open full screen when clicked. false turns that off for the whole site.
export const lightbox: boolean = true

// What stands under a post, besides tags and "Read next".
export const blog = {
  /** Buttons that share the post. */
  share: false,
  /** A newsletter box. It posts the address to newsletterUrl, which your server or mail service answers. */
  newsletter: false,
  newsletterUrl: '/api/newsletter',
  /** A box about the writer: fill in name to show it. picture is a file in pictures/. */
  author: { name: '', picture: '', line: '' },
}

// The site's main action (menuCta in words/<code>.json) also stands in the header on wide screens,
// except on the page it leads to. false keeps it in the menu only.
export const headerCta: boolean = true

// What the header's menu button says. 'section': the section you are in. 'menu': the word for "Menu"
// (sectionMenu.menu in words/<code>.json) on every page.
export const menuButton: 'section' | 'menu' = 'section'

// The contact form. The page's form and the server (workers/form-handler.ts) both read this.
export const contact = {
  /** Email is always required. */
  requireName: true,
  requireMessage: true,
  /** An extra, optional Company field. */
  showCompany: false,
  /** Name and Email only. */
  compact: false,
  /** Another way to reach you, shown on the contact page and after a failed send. Empty: not shown. */
  email: '',
  phone: '',
}

// A compact form has no message field, so none can be required.
export const requiredFields = {
  name: contact.requireName,
  message: contact.requireMessage && !contact.compact,
}

// Color pairs of your own design, checked in every build together with the starter's.
// A color is a hex value or a token name (primary, primaryFg, bg, fg, muted, accent, success, danger),
// read from the light and the dark palette. large: true for big text and borders (3:1, else 4.5:1).
export const contrastPairs: { name: string; fg: string; bg: string; large?: boolean }[] = []
