import { useEffect } from 'react'
import { Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router'
import { locale } from '../site.config'
import { Layout as SiteLayout } from './parts/Layout'
import './styles/app.css'

export default function Root() {
  // In the built site none of React is sent to the visitor. In dev the page runs React,
  // and the parts are started here the same way the built scripts start them.
  useEffect(() => {
    if (import.meta.env.DEV) void import('./browser/dev').then((m) => m.start())
  }, [])
  return (
    <html lang={locale.lang}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/logo.svg" type="image/svg+xml" />
        <Meta />
        <Links />
      </head>
      <body>
        <SiteLayout>
          <Outlet />
        </SiteLayout>
        {import.meta.env.DEV ? (
          <>
            <ScrollRestoration />
            <Scripts />
          </>
        ) : null}
      </body>
    </html>
  )
}
