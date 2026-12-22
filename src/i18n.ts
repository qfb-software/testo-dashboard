import { createI18n } from 'vue-i18n'
import en from './locales/en'
import tr from './locales/tr'

export type Language = 'tr' | 'en'
const storedLanguage = localStorage.getItem('safecheck-admin-language')
const initialLocale: Language = storedLanguage === 'tr' || storedLanguage === 'en'
  ? storedLanguage
  : (navigator.language.toLowerCase().startsWith('en') ? 'en' : 'tr')

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale,
  fallbackLocale: 'tr',
  messages: { tr, en },
})

export function setLanguage(language: Language) {
  i18n.global.locale.value = language
  localStorage.setItem('safecheck-admin-language', language)
  document.documentElement.lang = language
}

export function formatDate(value: Date | string | number, language: Language, options: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'tr-TR', options).format(new Date(value))
}

export function formatNumber(value: number, language: Language, options: Intl.NumberFormatOptions = {}) {
  return new Intl.NumberFormat(language === 'en' ? 'en-US' : 'tr-TR', options).format(value)
}

export function formatPercent(value: number, language: Language) {
  return new Intl.NumberFormat(language === 'en' ? 'en-US' : 'tr-TR', { style: 'percent', maximumFractionDigits: 0 }).format(value / 100)
}
