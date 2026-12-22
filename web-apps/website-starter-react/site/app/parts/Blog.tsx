// The pages of the blog: the list, a tag's list and a post. The words are in words/<code>.json,
// the settings in site.config.ts, the look in app/styles/blocks/blog.css.
import { BlogPostCard } from '@kaigilb/gilbwebsitecode-react-blog-post-card'
import { blog as settings, lightbox } from '../../site.config'
import { fill, readNext } from '../../scripts/lib/model.mjs'
import { type ListPage, type Post, site, type TagPage } from '../content'
import { formatDate } from '../lib'
import { mainLang, useWords } from '../words'
import { A } from './A'
import { PageNewsletterSignup, PageShare, PartLink } from './blocks'
import { mdxComponents } from './mdx'
import { Picture } from './Picture'
import { NoZoom, Opens } from './zoom'
import '../styles/blocks/blog.css'

const blogHome = (lang: string) => `${lang === mainLang ? '' : `/${lang}`}/blog/`

function PostDate({ date }: { date: string }) {
  const { dateLocale } = useWords()
  return <time dateTime={date}>{formatDate(date, dateLocale)}</time>
}

/** A picture from pictures/. A file in public/ (starting with /) is only used when the post is shared. */
const pictureOf = (post: Post) => (post.meta.image && !post.meta.image.startsWith('/') ? post.meta.image : undefined)

/** Every tag of the language, the one shown marked. */
function TagRow({ lang, here }: { lang: string; here?: string }) {
  const { blog } = useWords()
  const tags = new Map(site.posts[lang]!.flatMap((post) => post.tags.map((tag) => [tag.slug, tag.name] as const)))
  if (!tags.size) return null
  return (
    <nav aria-label={blog.tags}>
      <ul className="tag-list">
        <li><A className="tag" href={blogHome(lang)} aria-current={here ? undefined : 'page'}>{blog.allTags}</A></li>
        {[...tags].sort((a, b) => a[1].localeCompare(b[1], lang)).map(([slug, name]) => (
          <li key={slug}><A className="tag" href={`${blogHome(lang)}tag/${slug}/`} aria-current={slug === here ? 'page' : undefined}>{name}</A></li>
        ))}
      </ul>
    </nav>
  )
}

interface CardProps {
  post: Post
  featured?: boolean
  /** The first picture the page shows. */
  priority?: boolean
  level?: 2 | 3
}

function Card({ post, featured = false, priority = false, level = 2 }: CardProps) {
  const { blog, dateLocale } = useWords()
  const picture = pictureOf(post)
  return (
    <NoZoom>
      <BlogPostCard
        title={post.meta.title!}
        to={post.route}
        linkComponent={PartLink}
        excerpt={post.meta.description}
        date={post.date}
        formatDate={(date) => formatDate(date, dateLocale)}
        readingTime={fill(blog.readingTime, { n: post.minutes })}
        headingLevel={level}
        layout={featured ? 'featured' : 'card'}
        // The title names the card, so its picture is decoration.
        picture={picture ? <Picture src={picture} alt="" ratio={featured ? '4/3' : '3/2'} priority={priority} sizes={featured ? '(min-width: 768px) 44rem, 100vw' : '(min-width: 1024px) 36rem, (min-width: 640px) 50vw, 100vw'} /> : undefined}
      />
    </NoZoom>
  )
}

/**
 * The cards after the newest one: three to a row on a wide screen and two on a tablet, and the
 * first or last ones grow so that no row is left half empty.
 */
function cardSpan(i: number, n: number): string | undefined {
  const names = []
  if (n === 1) names.push('span-all')
  else if (n % 3 === 1 ? i >= n - 4 : n % 3 === 2 && i < 2) names.push('span-half')
  if (n % 2 === 1 && i === n - 1) names.push('tablet-all')
  return names.join(' ') || undefined
}

/** A very long title is set smaller, so it does not fill its card. */
const cardClass = (post: Post, i: number, n: number) => [cardSpan(i, n), post.meta.title!.length > 50 ? 'long' : ''].filter(Boolean).join(' ') || undefined

export function PostList({ page }: { page: ListPage | TagPage }) {
  const { blog } = useWords()
  const home = blogHome(page.lang)
  const address = (n: number) => (n === 1 ? home : `${home}page/${n}/`)
  const featured = page.kind === 'tag' || page.pageNo === 1 ? page.posts[0] : undefined
  const rest = featured ? page.posts.slice(1) : page.posts
  const first = page.posts.findIndex(pictureOf)
  return (
    <div className="blog" data-list="">
      <header className="blog-head">
        <h1 className="blog-title">{page.meta.title}</h1>
        {page.kind === 'list' && page.intro ? <div className="blog-intro"><page.intro components={mdxComponents} /></div> : null}
        <TagRow lang={page.lang} here={page.kind === 'tag' ? page.tag.slug : undefined} />
      </header>
      {featured ? <div className="blog-first"><Card post={featured} featured priority={first === 0} /></div> : null}
      {rest.length ? (
        <ul className="blog-grid">
          {rest.map((post, i) => (
            <li key={post.route} className={cardClass(post, i, rest.length)}>
              <Card post={post} priority={!featured && page.posts.indexOf(post) === first && i < 2} />
            </li>
          ))}
        </ul>
      ) : null}
      {page.kind === 'list' && page.pageCount > 1 ? (
        <nav className="pager" aria-label={blog.pages}>
          {page.pageNo > 1 ? <A className="more" rel="prev" href={address(page.pageNo - 1)}>{blog.newer}</A> : <span />}
          <span className="post-meta">{page.pageNo} / {page.pageCount}</span>
          {page.pageNo < page.pageCount ? <A className="more" rel="next" href={address(page.pageNo + 1)}>{blog.older}</A> : <span />}
        </nav>
      ) : null}
    </div>
  )
}

function Author() {
  const { name, picture, line } = settings.author
  if (!name) return null
  return (
    <div className="author">
      {picture ? <NoZoom><Picture src={picture} alt="" ratio="1/1" sizes="4rem" /></NoZoom> : null}
      <p><strong>{name}</strong>{line ? <span>{line}</span> : null}</p>
    </div>
  )
}

export function PostView({ post }: { post: Post }) {
  const { blog, lightbox: viewer } = useWords()
  const picture = pictureOf(post)
  const next = readNext<Post>(post, site.posts[post.lang]!)
  return (
    <>
      {/* The finishing step gives the article the viewer's script if a picture in it opens. */}
      <article className="post" data-post="" data-enhance={lightbox && import.meta.env.DEV ? 'image-lightbox' : undefined} data-words={lightbox ? JSON.stringify(viewer) : undefined}>
        <Opens value>
          <header className="post-head">
            <h1 className="post-h1">{post.meta.title}</h1>
            <p className="post-lead">{post.meta.description}</p>
            <p className="post-meta">
              {post.meta.author ? <span>{fill(blog.by, { author: post.meta.author })}</span> : null}
              <PostDate date={post.date} />
              <span>{fill(blog.readingTime, { n: post.minutes })}</span>
              {post.updated ? <span>{fill(blog.updated, { date: '' })}<PostDate date={post.updated} /></span> : null}
            </p>
          </header>
          {picture ? (
            <div className="post-cover">
              <Picture src={picture} alt={post.meta.imageAlt ?? ''} priority ratio="16/9" phone={{ ratio: '4/3' }} sizes="(min-width: 1100px) 64rem, 100vw" />
            </div>
          ) : null}
          <post.Content components={mdxComponents} />
        </Opens>
      </article>
      <div className="post-end">
        {post.tags.length ? (
          <ul className="tag-list" aria-label={blog.tags}>
            {post.tags.map((tag) => <li key={tag.slug}><A className="tag" href={`${blogHome(post.lang)}tag/${tag.slug}/`}>{tag.name}</A></li>)}
          </ul>
        ) : null}
        {settings.share ? <PageShare /> : null}
        <Author />
        {settings.newsletter ? <PageNewsletterSignup actionUrl={settings.newsletterUrl} /> : null}
        <nav className="post-nav" aria-label={blog.pages}>
          {post.older ? <p><span className="post-meta">{blog.previous}</span><A className="more" rel="prev" href={post.older.route}>{post.older.meta.title}</A></p> : null}
          {post.newer ? <p><span className="post-meta">{blog.next}</span><A className="more" rel="next" href={post.newer.route}>{post.newer.meta.title}</A></p> : null}
          <p><A className="more" href={blogHome(post.lang)}>{blog.all}</A></p>
        </nav>
      </div>
      {next.length ? (
        <aside className="read-next" aria-label={blog.readNext}>
          <h2>{blog.readNext}</h2>
          <ul className={`read-next-grid cards-${next.length}`}>
            {next.map((other) => <li key={other.route}><Card post={other} level={3} /></li>)}
          </ul>
        </aside>
      ) : null}
    </>
  )
}
