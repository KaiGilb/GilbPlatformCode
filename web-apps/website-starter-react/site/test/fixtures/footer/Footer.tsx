// An owner's footer: exported as Footer from app/sections/, it takes the starter's place.
import type { SiteFooterProps } from '@kaigilb/gilbwebsitecode-react-site-footer'

export function Footer({ brandName, tagline, links = [], contact }: SiteFooterProps) {
  return (
    <footer className="bg-brand-fg text-brand-bg">
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-10 md:grid-cols-2">
        <div>
          <p className="text-2xl font-bold">{brandName}</p>
          {tagline ? <p>{tagline}</p> : null}
          {contact?.email ? <p><a className="inline-flex min-h-11 items-center underline" href={`mailto:${contact.email}`}>{contact.email}</a></p> : null}
        </div>
        <ul className="flex flex-wrap content-start gap-x-6 md:justify-end">
          {links.map((link) => <li key={link.href}><a className="inline-flex min-h-11 items-center underline" href={link.href}>{link.label}</a></li>)}
        </ul>
      </div>
    </footer>
  )
}
