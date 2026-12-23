// The plain elements Markdown makes. Each gets a class (prose-p, prose-h2, ...) and starter.css styles
// only that class, so the markup of your own components is never touched.
import { createElement, type ComponentProps, type ElementType } from 'react'
import { A } from './A'

const withClass = (tag: ElementType, name: string) =>
  function Prose({ className, ...rest }: { className?: string }) {
    return createElement(tag, { className: className ? `${name} ${className}` : name, ...rest })
  }

export const proseElements = {
  h1: withClass('h1', 'prose-h1'),
  h2: withClass('h2', 'prose-h2'),
  h3: withClass('h3', 'prose-h3'),
  h4: withClass('h4', 'prose-h4'),
  p: withClass('p', 'prose-p'),
  ul: withClass('ul', 'prose-ul'),
  ol: withClass('ol', 'prose-ol'),
  blockquote: withClass('blockquote', 'prose-blockquote'),
  pre: withClass('pre', 'prose-pre'),
  // A wide table scrolls inside its own box; the keyboard can reach it.
  table: ({ className, ...rest }: ComponentProps<'table'>) => (
    <div className="table-scroll" tabIndex={0}>
      <table className={className ? `prose-table ${className}` : 'prose-table'} {...rest} />
    </div>
  ),
  hr: withClass('hr', 'prose-hr'),
  a: withClass(A, 'prose-a') as (props: ComponentProps<'a'>) => ReturnType<typeof A>,
}
