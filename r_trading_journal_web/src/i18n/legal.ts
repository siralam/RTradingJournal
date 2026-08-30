import i18n, { FALLBACK_LANGUAGE, SUPPORTED_LANGUAGES } from './index';

/**
 * The legal pages live in their own i18next namespace, loaded on demand.
 *
 * The privacy policy and terms are ~110 keys of prose per language — roughly
 * as much text as the whole rest of the app. `./index.ts` imports the main
 * bundles eagerly, so putting this text there would make every visitor
 * download two policies before the dashboard's first paint, to read a page
 * almost none of them will open. A dynamic import keeps it in its own chunk.
 */
export const LEGAL_NAMESPACE = 'legal';

function isSupported(
  language: string,
): language is (typeof SUPPORTED_LANGUAGES)[number] {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(language);
}

/**
 * Keyed by the SUPPORTED_LANGUAGES union, not by `string`: adding a language to
 * `./index.ts` without adding its legal bundle here is then a type error at
 * build time, rather than a runtime "loaders[x] is not a function" surfacing as
 * a generic load failure on the policy page.
 */
const loaders: Record<
  (typeof SUPPORTED_LANGUAGES)[number],
  () => Promise<{ default: object }>
> = {
  en: () => import('./locales/legal.en.json'),
  'zh-TW': () => import('./locales/legal.zh-TW.json'),
};

/**
 * Loads the legal bundle for `language` into i18next, or the fallback
 * language's bundle when that language has none. Resolves immediately if the
 * bundle is already present, so re-renders and language round-trips do not
 * re-fetch. Rejects if the chunk cannot be fetched — the caller must surface
 * that rather than render a page full of raw translation keys.
 */
export async function loadLegalBundle(language: string): Promise<void> {
  const resolved = isSupported(language) ? language : FALLBACK_LANGUAGE;

  if (i18n.hasResourceBundle(resolved, LEGAL_NAMESPACE)) return;

  const bundle = await loaders[resolved]();
  i18n.addResourceBundle(resolved, LEGAL_NAMESPACE, bundle.default, true, true);
}
