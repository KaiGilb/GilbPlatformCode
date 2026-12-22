// Menu and footer, as data. Brand values (name, logo, colors) are in design-tokens.json.
export interface MenuLink {
  label: string
  to: string
}

export const menu: MenuLink[] = [
  { label: 'Home', to: '/' },
  { label: 'Services', to: '/services/' },
  { label: 'About', to: '/about/' },
  { label: 'Contact', to: '/contact/' },
]

export const locale = { lang: 'en', og: 'en_US' }

// The default share picture, used by a page without its own image. A file in public/.
export const shareCard = { path: '/og-card.png', width: 1200, height: 630, type: 'image/png', alt: 'Sample Studio' }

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
