// Supported locales for transactional email. Mirrors the values accepted by
// UserSettings.preferredLanguage (see user-settings DTOs). Keep this in sync.
export const SUPPORTED_LOCALES = ['en', 'zh-TW'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

export function resolveLocale(preferred: string | null | undefined): Locale {
  if (!preferred) return DEFAULT_LOCALE;
  return (SUPPORTED_LOCALES as readonly string[]).includes(preferred)
    ? (preferred as Locale)
    : DEFAULT_LOCALE;
}
