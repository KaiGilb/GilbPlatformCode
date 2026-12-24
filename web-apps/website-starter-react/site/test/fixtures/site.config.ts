// The settings of the site the tests build, so they do not depend on your site.config.ts.
export const locales: string[] = ['en']
export const shareCard = { off: false, path: '', alt: '' }
export const lightbox: boolean = true
export const blog = { share: false, newsletter: false, newsletterUrl: '/api/newsletter', author: { name: '', picture: '', line: '' } }
export const headerCta: boolean = true
export const menuButton: 'section' | 'menu' = 'section'
export const contact = { requireName: true, requireMessage: true, showCompany: false, compact: false, email: '', phone: '' }
export const requiredFields = { name: true, message: true }
export const contrastPairs: { name: string; fg: string; bg: string; large?: boolean }[] = []
