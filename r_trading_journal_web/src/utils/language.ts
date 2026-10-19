import i18n, {
  PREFERRED_LANGUAGE_STORAGE_KEY,
  resolveBrowserLanguage,
} from '../i18n';

export async function applyLanguagePreference(
  preferred: string | null | undefined,
): Promise<void> {
  try {
    if (preferred) {
      localStorage.setItem(PREFERRED_LANGUAGE_STORAGE_KEY, preferred);
    } else {
      localStorage.removeItem(PREFERRED_LANGUAGE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }

  const target = preferred ?? resolveBrowserLanguage();
  if (i18n.language !== target) {
    await i18n.changeLanguage(target);
  }
}
