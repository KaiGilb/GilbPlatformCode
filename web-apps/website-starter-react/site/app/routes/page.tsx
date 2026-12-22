import { useLocation } from 'react-router'
import { findPage, langOf, type Page, site } from '../content'
import { PostList, PostView } from '../parts/Blog'
import { mdxComponents } from '../parts/mdx'
import { seo, type SeoInput } from '../seo'
import { words } from '../words'

export function meta({ location }: { location: { pathname: string } }) {
  const page = findPage(location.pathname)
  const path = decodeURI(location.pathname).replace(/\/*$/, '/')
  if (!page) {
    const lang = langOf(path)
    return seo({ title: words[lang]!.notFoundTitle, description: words[lang]!.notFoundDescription, noindex: true, path, lang })
  }
  const { title, description, image, imageAlt, noindex } = page.meta
  if (!title || !description) throw new Error(`${'file' in page ? page.file : page.route} needs a title and a description in its frontmatter.`)
  // The 404 page is written as /404.html.
  const input: SeoInput = { title, description, image, imageAlt, noindex, lang: page.lang, alternates: page.alternates, path: path === '/404/' ? '/404.html' : path, route: page.route }
  return seo({ ...input, ...blogSeo(page) })
}

/** The extra head of the blog's pages: where they are, and for a post, what it is. */
function blogSeo(page: Page): Partial<SeoInput> {
  if (page.kind === 'page') return {}
  const text = words[page.lang]!
  const home = `${page.lang === site.main ? '' : `/${page.lang}`}/blog/`
  const trail = [{ name: text.blog.title, path: home }]
  if (page.kind !== 'post') return { crumbs: page.route === home ? trail : [...trail, { name: page.meta.title!, path: page.route }] }
  return {
    crumbs: [...trail, { name: page.meta.title!, path: page.route }],
    prev: page.older?.route,
    next: page.newer?.route,
    article: {
      published: page.date,
      modified: page.updated ?? page.date,
      author: page.meta.author,
      tags: page.tags.map((t) => t.name),
    },
  }
}

export default function PageRoute() {
  const { pathname } = useLocation()
  const page = findPage(pathname)
  if (!page) return <div className="content"><h1 className="prose-h1">{words[langOf(pathname)]!.notFoundTitle}</h1></div>
  if (page.kind === 'post') return <PostView post={page} />
  if (page.kind !== 'page') return <PostList page={page} />
  return (
    <div className="content">
      <page.Content components={mdxComponents} />
    </div>
  )
}
