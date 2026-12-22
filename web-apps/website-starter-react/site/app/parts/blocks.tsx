// The other blocks a content file may use: each with the site's own link and pictures, in the
// language of the page.
import { BlogPostCard, type BlogPostCardProps } from '@kaigilb/gilbwebsitecode-react-blog-post-card'
import { CtaSection, type CtaSectionProps } from '@kaigilb/gilbwebsitecode-react-cta-section'
import { FeatureGrid, type FeatureGridProps } from '@kaigilb/gilbwebsitecode-react-feature-grid'
import { ImageGallery, type ImageGalleryProps } from '@kaigilb/gilbwebsitecode-react-image-gallery'
import { NewsletterSignup, type NewsletterSignupProps } from '@kaigilb/gilbwebsitecode-react-newsletter-signup'
import { ShareButtons, type ShareButtonsProps } from '@kaigilb/gilbwebsitecode-react-share-buttons'
import { SiteFooter } from '@kaigilb/gilbwebsitecode-react-site-footer'
import { Testimonial, Testimonials, type TestimonialItem, type TestimonialProps, type TestimonialsProps } from '@kaigilb/gilbwebsitecode-react-testimonial'
import { Children, cloneElement, isValidElement, type ComponentProps, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { inLanguage } from '../../scripts/lib/model.mjs'
import { findPage } from '../content'
import { formatDate } from '../lib'
import { mainLang, useLang, useWords } from '../words'
import { A } from './A'
import { Picture, type PictureProps } from './Picture'
import { NoZoom, Opens } from './zoom'
import '../styles/blocks/pullquote.css'

/** The parts draw their links with this, so they get the closing slash too. */
export const PartLink = ({ to, ...rest }: { to: string } & Omit<ComponentProps<'a'>, 'href'>) => <A href={to} {...rest} />

/** A file in pictures/ becomes the site's own picture; a file in public/ or elsewhere stays an address. */
const own = (src: string | undefined, props: Omit<PictureProps, 'src'>): ReactNode =>
  src && !/^(\/|https?:)/.test(src) ? <Picture src={src} {...props} /> : undefined

const useLocal = () => {
  const lang = useLang()
  return (to: string) => inLanguage(to, lang, mainLang)
}

export function PageBlogPostCard({ image, imageAlt, ...props }: BlogPostCardProps) {
  const local = useLocal()
  const { dateLocale } = useWords()
  const picture = own(image, { alt: imageAlt ?? '', ratio: '16/9', sizes: '(min-width: 768px) 44rem, 100vw' })
  return (
    <NoZoom>
      <BlogPostCard linkComponent={PartLink} formatDate={(date) => formatDate(date, dateLocale)} {...props} to={local(props.to)} imageAlt={imageAlt} image={picture ? undefined : image} picture={picture ?? props.picture} />
    </NoZoom>
  )
}

export function PageCtaSection({ image, imageAlt = '', ctaTo = '/contact/', secondaryTo, ...props }: CtaSectionProps) {
  const local = useLocal()
  const picture = own(image, { alt: imageAlt, sizes: '100vw' })
  return (
    <NoZoom>
      <CtaSection linkComponent={PartLink} {...props} ctaTo={local(ctaTo)} secondaryTo={secondaryTo ? local(secondaryTo) : undefined} imageAlt={imageAlt} image={picture ? undefined : image} picture={picture ?? props.picture} />
    </NoZoom>
  )
}

/** `priority` is set by the build on a grid that opens a page: its first row then loads at once. */
export function PageFeatureGrid({ features, priority, ...props }: FeatureGridProps) {
  return (
    <FeatureGrid
      {...props}
      priority={priority}
      features={features.map((feature, i) => {
        const picture = own(feature.image, { alt: feature.imageAlt ?? '', ratio: '16/9', sizes: '(min-width: 768px) 24rem, 100vw', priority: priority && i === 0, eager: priority && i < (props.layout === 'rows' ? 1 : 3) })
        return picture ? { ...feature, image: undefined, picture } : feature
      })}
    />
  )
}

/** A gallery opens full screen everywhere. */
export function Gallery({ images, ...props }: ImageGalleryProps) {
  const { lightbox: words } = useWords()
  return (
    <Opens value>
      <div data-enhance="image-lightbox" data-words={JSON.stringify(words)}>
        <ImageGallery
          {...props}
          images={images.map((image) => ({ ...image, picture: image.picture ?? own(image.src, { alt: image.alt, sizes: '(min-width: 768px) 24rem, 100vw' }) }))}
        />
      </div>
    </Opens>
  )
}

const face = <T extends TestimonialItem>(item: T): T => {
  const picture = own(item.avatar, { alt: item.author, ratio: '1/1', sizes: '8rem' })
  return picture ? { ...item, avatar: undefined, picture } : item
}

export function PageTestimonial(props: TestimonialProps) {
  return <NoZoom><Testimonial {...face(props)} /></NoZoom>
}

export function PageTestimonials({ items, ...props }: TestimonialsProps) {
  return <NoZoom><Testimonials {...props} items={items.map(face)} /></NoZoom>
}

export function PageNewsletterSignup({ labels, ...props }: NewsletterSignupProps) {
  const { newsletter: text } = useWords()
  const { heading, subtitle, button, ...rest } = text
  return <NewsletterSignup heading={heading} subtitle={subtitle} buttonLabel={button} labels={{ ...rest, ...labels }} {...props} />
}

/** Share links for the page they are on, unless given another address. */
export function PageShare({ url, title, ...props }: Partial<ShareButtonsProps>) {
  const { pathname } = useLocation()
  const { share } = useWords()
  return <ShareButtons {...share} {...props} url={url ?? new URL(pathname.replace(/\/*$/, '/'), __SITE_URL__).href} title={title ?? findPage(pathname)?.meta.title ?? ''} />
}

export const PageSiteFooter = (props: ComponentProps<typeof SiteFooter>) => <SiteFooter linkComponent={PartLink} {...props} />

/** Two or three pictures side by side; on a phone, one under the other. */
export function Row({ children }: { children: ReactNode }) {
  return <div className="pictures">{Children.map(children, (child) => (isValidElement(child) ? cloneElement(child, { 'data-row': '' } as object) : child))}</div>
}

export function Pullquote({ by, children }: { by?: string; children: ReactNode }) {
  return (
    <figure className="pullquote">
      <blockquote>{children}</blockquote>
      {by ? <figcaption>{by}</figcaption> : null}
    </figure>
  )
}
