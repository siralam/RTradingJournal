import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './locales/en.json';
import zhTW from './locales/zh-TW.json';

const resources = {
  en: {
    translation: en,
  },
  'zh-TW': {
    translation: zhTW,
  },
};

export const SUPPORTED_LANGUAGES = Object.keys(resources) as Array<
  keyof typeof resources
>;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

/**
 * Each language's own name, written in that language (so a reader finds
 * theirs whatever language the page is in). `short` is the compact form for
 * a tight button. Keyed by the union, so adding a language to `resources`
 * fails to compile until it has a name here.
 */
export const LANGUAGE_NAMES: Record<
  SupportedLanguage,
  { name: string; short: string }
> = {
  en: { name: 'English', short: 'EN' },
  'zh-TW': { name: '繁體中文', short: '中文' },
};

export const FALLBACK_LANGUAGE: (typeof SUPPORTED_LANGUAGES)[number] = 'en';
export const PREFERRED_LANGUAGE_STORAGE_KEY = 'rtj.preferredLanguage';

export function resolveBrowserLanguage(): string {
  const candidates: string[] = [];
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages))
      candidates.push(...navigator.languages);
    if (navigator.language) candidates.push(navigator.language);
  }
  for (const candidate of candidates) {
    const exact = SUPPORTED_LANGUAGES.find((lang) => lang === candidate);
    if (exact) return exact;
    const base = candidate.split('-')[0];
    const prefixMatch = SUPPORTED_LANGUAGES.find(
      (lang) => lang.split('-')[0] === base,
    );
    if (prefixMatch) return prefixMatch;
  }
  return FALLBACK_LANGUAGE;
}

/**
 * The language saved on this device, or `null` when there is none. Only
 * `applyLanguagePreference` writes it, and only for a real choice (a `null`
 * choice removes it). So it is either a pick made on this device while signed
 * out, or a copy of the signed-in account's saved language.
 */
export function readCachedPreference(): string | null {
  try {
    const value = localStorage.getItem(PREFERRED_LANGUAGE_STORAGE_KEY);
    if (value && (SUPPORTED_LANGUAGES as readonly string[]).includes(value)) {
      return value;
    }
  } catch {
    // ignore storage errors (e.g. SSR, disabled storage)
  }
  return null;
}

const initialLanguage = readCachedPreference() ?? resolveBrowserLanguage();

// Keep <html lang> in step with the page language: screen readers pick
// their voice from it, and browsers pick CJK glyph shapes from it.
i18n.on('languageChanged', (language) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = language;
  }
});

i18n.use(initReactI18next).init({
  resources,
  lng: initialLanguage,
  fallbackLng: FALLBACK_LANGUAGE,
  debug: import.meta.env.DEV,
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
