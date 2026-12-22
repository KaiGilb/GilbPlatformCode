// The fixed words of the site, one file per language in words/.
import { createContext, useContext } from 'react'
import { locales } from '../site.config'
import type en from '../words/en.json'

export type Words = typeof en

export const words: Record<string, Words> = Object.fromEntries(
  Object.entries(import.meta.glob<Words>('../words/*.json', { eager: true, import: 'default' })).map(([path, value]) => [path.slice(9, -5), value]),
)

export const mainLang = locales[0]!

/** The language of the page being drawn. */
export const LangContext = createContext(mainLang)
export const useLang = () => useContext(LangContext)
export const useWords = () => words[useLang()]!
