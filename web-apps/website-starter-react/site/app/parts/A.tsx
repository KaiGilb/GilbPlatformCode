// The link to use inside the site: it adds the closing slash. A plain link: the browser loads the page.
import type { ComponentProps } from 'react'
import { withSlash } from '../lib'

export function A({ href = '', ...rest }: ComponentProps<'a'>) {
  return <a href={withSlash(href)} {...rest} />
}
