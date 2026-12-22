// What a content file may use without an import.
import { ContactForm, type ContactFormProps } from '@kaigilb/gilbwebsitecode-react-contact-form'
import { Hero, type HeroProps } from '@kaigilb/gilbwebsitecode-react-hero'
import { Pricing, type Plan } from '@kaigilb/gilbwebsitecode-react-pricing'
import type { ComponentProps } from 'react'
import { contact } from '../../site.config'
import { A } from './A'
import { Island } from './Island'
import { OtherWays } from './OtherWays'
import { PageList } from './PageList'
import { Picture } from './Picture'
import { proseElements } from './prose'

/** The parts draw their links with this, so they get the closing slash too. */
const PartLink = ({ to, ...rest }: { to: string } & Omit<ComponentProps<'a'>, 'href'>) => <A href={to} {...rest} />

// Your own sections: every component exported from a file in app/sections/.
const sections: Record<string, unknown> = {}
for (const module of Object.values(import.meta.glob<Record<string, unknown>>('../sections/*.tsx', { eager: true }))) {
  for (const [name, value] of Object.entries(module)) {
    if (!/^[A-Z]/.test(name) || typeof value !== 'function') continue
    if (sections[name] && sections[name] !== value) throw new Error(`Two sections in app/sections/ are both called ${name}.`)
    sections[name] = value
  }
}

const builtIn = {
  ...proseElements,
  A,
  Picture,
  Island,
  PageList,
  OtherWays,
  Hero: (props: HeroProps) => <Hero linkComponent={PartLink} {...props} />,
  Pricing: (props: { heading?: string; plans: Plan[] }) => <Pricing linkComponent={PartLink} {...props} />,
  ContactForm: (props: ContactFormProps) => (
    <ContactForm
      turnstileSiteKey={__TURNSTILE_SITE_KEY__ || undefined}
      requireName={contact.requireName}
      requireMessage={contact.requireMessage}
      showCompany={contact.showCompany}
      compact={contact.compact}
      {...props}
    />
  ),
}

for (const name of Object.keys(sections)) {
  if (name in builtIn) throw new Error(`app/sections/ exports ${name}, which the starter already has. Give it another name.`)
}

export const mdxComponents = { ...sections, ...builtIn }
