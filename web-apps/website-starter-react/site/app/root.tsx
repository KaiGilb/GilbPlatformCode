import { useEffect } from 'react'
import { Links, Meta, Outlet, Scripts, ScrollRestoration, useLocation } from 'react-router'
import tokens from '../design-tokens.json'
import { findPage, langOf } from './content'
import { letterIcon } from './lib'
import { Layout as SiteLayout } from './parts/Layout'
import './styles/app.css'
import { LangContext } from './words'

export default function Root() {
  // In the built site none of React is sent to the visitor. In dev the page runs React,
  // and the parts are started here the same way the built scripts start them.
  useEffect(() => {
    if (import.meta.env.DEV) void import('./browser/dev').then((m) => m.start())
  }, [])
  const { pathname } = useLocation()
  const lang = findPage(pathname)?.lang ?? langOf(pathname)
  return (
    <html lang={lang}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {tokens.brand.identity.logo ? (
          <link rel="icon" href={tokens.brand.identity.logo} type={tokens.brand.identity.logo.endsWith('.svg') ? 'image/svg+xml' : undefined} />
        ) : (
          // Without one a browser asks for /favicon.ico, which is not there.
          <link rel="icon" href={letterIcon(tokens.brand.identity.siteName, tokens.brand.color)} type="image/svg+xml" />
        )}
        <Meta />
        <Links />
      </head>
      <body>
        <LangContext value={lang}>
          <SiteLayout>
            <Outlet />
          </SiteLayout>
        </LangContext>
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
