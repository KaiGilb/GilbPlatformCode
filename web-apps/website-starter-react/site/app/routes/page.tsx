import { useLocation } from 'react-router'
import { findPage } from '../content'
import { mdxComponents } from '../parts/mdx'
import { seo } from '../seo'

const missing = {
  title: 'Page not found',
  description: 'There is no page at this address.',
  noindex: true,
}

export function meta({ location }: { location: { pathname: string } }) {
  const page = findPage(location.pathname)
  const path = location.pathname.replace(/\/*$/, '/')
  if (!page) return seo({ ...missing, path })
  const { title, description, image, imageAlt, noindex } = page.meta
  if (!title || !description) throw new Error(`${page.file} needs a title and a description in its frontmatter.`)
  // The 404 page is written as /404.html.
  return seo({ title, description, image, imageAlt, noindex, path: path === '/404/' ? '/404.html' : path })
}

export default function PageRoute() {
  const { pathname } = useLocation()
  const page = findPage(pathname)
  if (!page) return <div className="content"><h1 className="prose-h1">{missing.title}</h1></div>
  return (
    <div className="content">
      <page.Content components={mdxComponents} />
    </div>
  )
}
