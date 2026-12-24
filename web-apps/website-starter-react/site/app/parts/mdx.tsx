// What a content file may use without an import.
import { ContactForm, type ContactFormProps } from '@kaigilb/gilbwebsitecode-react-contact-form'
import { Faq } from '@kaigilb/gilbwebsitecode-react-faq'
import { Hero, type HeroProps } from '@kaigilb/gilbwebsitecode-react-hero'
import { Pricing, type PricingProps } from '@kaigilb/gilbwebsitecode-react-pricing'
import { Reveal } from '@kaigilb/gilbwebsitecode-react-scroll-frame'
import { SectionHeading } from '@kaigilb/gilbwebsitecode-react-section-heading'
import { contact } from '../../site.config'
import { inLanguage } from '../../scripts/lib/model.mjs'
import { mainLang, useLang, useWords } from '../words'
import { A } from './A'
import { Gallery, PageBlogPostCard, PageCtaSection, PageFeatureGrid, PageNewsletterSignup, PageShare, PageTestimonial, PageTestimonials, PartLink, Pullquote, Row } from './blocks'
import { Island } from './Island'
import { OtherWays } from './OtherWays'
import { MarkdownPicture } from './markdown'
import { moreComponents } from './more'
import { PageList } from './PageList'
import { Picture } from './Picture'
import { proseElements } from './prose'
import { sceneComponents } from './scenes'
import { sections } from './sections'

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
  ...moreComponents,
  ...sceneComponents,
  A,
  Picture,
  Island,
  PageList,
  OtherWays,
  Hero: PageHero,
  Pricing: (props: PricingProps) => <Pricing linkComponent={PartLink} {...props} />,
  ContactForm: PageContactForm,
  img: MarkdownPicture,
  Row,
  Pullquote,
  Faq,
  Reveal,
  SectionHeading,
  BlogPostCard: PageBlogPostCard,
  CtaSection: PageCtaSection,
  FeatureGrid: PageFeatureGrid,
  ImageGallery: Gallery,
  NewsletterSignup: PageNewsletterSignup,
  ShareButtons: PageShare,
  Testimonial: PageTestimonial,
  Testimonials: PageTestimonials,
}

for (const name of Object.keys(sections)) {
  if (name in builtIn) throw new Error(`app/sections/ exports ${name}, which the starter already has. Give it another name.`)
}

export const mdxComponents = { ...sections, ...builtIn }
