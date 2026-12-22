// What a content file may use without an import.
import { ContactForm, type ContactFormProps } from '@kaigilb/gilbwebsitecode-react-contact-form'
import { Hero, type HeroProps } from '@kaigilb/gilbwebsitecode-react-hero'
import { Pricing, type PricingProps } from '@kaigilb/gilbwebsitecode-react-pricing'
import type { ComponentProps } from 'react'
import { contact } from '../../site.config'
import { inLanguage } from '../../scripts/lib/model.mjs'
import { mainLang, useLang, useWords } from '../words'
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

// The parts speak the language of the page they are on.
function PageHero({ ctaTo = '/contact/', secondaryTo, ...props }: HeroProps) {
  const lang = useLang()
  return <Hero linkComponent={PartLink} {...props} ctaTo={inLanguage(ctaTo, lang, mainLang)} secondaryTo={secondaryTo ? inLanguage(secondaryTo, lang, mainLang) : undefined} />
}

function PageContactForm({ labels, ...props }: ContactFormProps) {
  const { contact: text } = useWords()
  return (
    <ContactForm
      turnstileSiteKey={__TURNSTILE_SITE_KEY__ || undefined}
      requireName={contact.requireName}
      requireMessage={contact.requireMessage}
      showCompany={contact.showCompany}
      compact={contact.compact}
      labels={{ ...text, ...labels }}
      {...props}
    />
  )
}

const builtIn = {
  ...proseElements,
  A,
  Picture,
  Island,
  PageList,
  OtherWays,
  Hero: PageHero,
  Pricing: (props: PricingProps) => <Pricing linkComponent={PartLink} {...props} />,
  ContactForm: PageContactForm,
}

for (const name of Object.keys(sections)) {
  if (name in builtIn) throw new Error(`app/sections/ exports ${name}, which the starter already has. Give it another name.`)
}

export const mdxComponents = { ...sections, ...builtIn }
