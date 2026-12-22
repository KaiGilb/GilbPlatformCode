// The pages of the blog: the list, a tag's list and a post. The words are in words/<code>.json.
import { fill } from '../../scripts/lib/model.mjs'
import type { ListPage, Post, TagPage } from '../content'
import { mainLang, useWords } from '../words'
import { A } from './A'
import { mdxComponents } from './mdx'
import { Picture } from './Picture'

const blogHome = (lang: string) => `${lang === mainLang ? '' : `/${lang}`}/blog/`

export function formatDate(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`))
}

function PostDate({ date }: { date: string }) {
  const { dateLocale } = useWords()
  return <time dateTime={date}>{formatDate(date, dateLocale)}</time>
}

function Tags({ post }: { post: Post }) {
  const { blog } = useWords()
  if (!post.tags.length) return null
  return (
    <ul className="tag-list" aria-label={blog.tags}>
      {post.tags.map((tag) => (
        <li key={tag.slug}>
          <A className="tag" href={`${blogHome(post.lang)}tag/${tag.slug}/`}>{tag.name}</A>
        </li>
      ))}
    </ul>
  )
}

/** A picture from pictures/. A file in public/ (starting with /) is only used when the post is shared. */
const pictureOf = (post: Post) => (post.meta.image && !post.meta.image.startsWith('/') ? post.meta.image : undefined)

function Cards({ posts }: { posts: Post[] }) {
  const first = posts.findIndex(pictureOf)
  return (
    <ul className="post-list">
      {posts.map((post, i) => (
        <li key={post.route}>
          {pictureOf(post) ? (
            <Picture src={pictureOf(post)!} alt={post.meta.imageAlt ?? ''} ratio="16/9" priority={i === first && i < 2} sizes="(min-width: 768px) 44rem, 100vw" />
          ) : null}
          <p className="post-meta"><PostDate date={post.date} /></p>
          <h2><A className="post-title" href={post.route}>{post.meta.title}</A></h2>
          <p>{post.meta.description}</p>
          <Tags post={post} />
        </li>
      ))}
    </ul>
  )
}

export function PostList({ page }: { page: ListPage | TagPage }) {
  const { blog } = useWords()
  const home = blogHome(page.lang)
  const address = (n: number) => (n === 1 ? home : `${home}page/${n}/`)
  return (
    <div className="blog" data-list="">
      <h1 className="prose-h1">{page.meta.title}</h1>
      {page.kind === 'tag' ? <p><A className="more" href={home}>{blog.all}</A></p> : null}
      <Cards posts={page.posts} />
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

export function PostView({ post }: { post: Post }) {
  const { blog } = useWords()
  const picture = pictureOf(post)
  return (
    <article className="content post">
      <header className="post-head">
        <h1 className="prose-h1">{post.meta.title}</h1>
        <p className="post-meta">
          <PostDate date={post.date} />
          {post.meta.author ? <> · {fill(blog.by, { author: post.meta.author })}</> : null}
          {post.updated ? <> · {fill(blog.updated, { date: '' })}<PostDate date={post.updated} /></> : null}
        </p>
        <Tags post={post} />
        {picture ? <Picture src={picture} alt={post.meta.imageAlt ?? ''} priority sizes="(min-width: 768px) 44rem, 100vw" /> : null}
      </header>
      <post.Content components={mdxComponents} />
      <nav className="post-nav" aria-label={blog.all}>
        {post.older ? <p><span className="post-meta">{blog.previous}</span><A className="more" rel="prev" href={post.older.route}>{post.older.meta.title}</A></p> : null}
        {post.newer ? <p><span className="post-meta">{blog.next}</span><A className="more" rel="next" href={post.newer.route}>{post.newer.meta.title}</A></p> : null}
        <p><A className="more" href={blogHome(post.lang)}>{blog.all}</A></p>
      </nav>
    </article>
  )
}
