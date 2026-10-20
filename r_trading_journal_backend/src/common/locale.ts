// Canonical app locale definitions. Mirrors the values accepted by
// UserSettings.preferredLanguage. Used wherever user-facing content is rendered
// in the recipient's language at creation time — transactional email (mail/)
// and in-app notifications (notification producers, e.g. import completion).
export const SUPPORTED_LOCALES = ['en', 'zh-TW'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

export function resolveLocale(preferred: string | null | undefined): Locale {
  if (!preferred) return DEFAULT_LOCALE;
  return (SUPPORTED_LOCALES as readonly string[]).includes(preferred)
    ? (preferred as Locale)
    : DEFAULT_LOCALE;
}
