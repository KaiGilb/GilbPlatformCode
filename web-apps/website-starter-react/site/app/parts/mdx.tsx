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

/** The parts draw their links with this, so they get the closing slash too. */
const PartLink = ({ to, ...rest }: { to: string } & Omit<ComponentProps<'a'>, 'href'>) => <A href={to} {...rest} />

export const mdxComponents = {
  a: A,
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
