import type { ReactNode } from 'react'
import { useWords } from '../words'
import { Footer } from './Footer'
import { Header } from './Header'

export function Layout({ children }: { children: ReactNode }) {
  const text = useWords()
  return (
    <div className="flex min-h-screen flex-col">
      <a className="skip-link" href="#main">{text.skip}</a>
      <Header />
      <main id="main" tabIndex={-1} className="flex-1">{children}</main>
      <Footer />
    </div>
  )
}
