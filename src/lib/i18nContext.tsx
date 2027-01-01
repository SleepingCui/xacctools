import { createContext, useContext } from 'react'
import { createTranslator, type Locale, type Translator } from './i18n'

export interface I18nValue {
  locale: Locale
  t: Translator
}

const fallback: I18nValue = { locale: 'cn', t: createTranslator('cn') }

export const I18nContext = createContext<I18nValue>(fallback)

export function useI18n(): I18nValue {
  return useContext(I18nContext)
}
