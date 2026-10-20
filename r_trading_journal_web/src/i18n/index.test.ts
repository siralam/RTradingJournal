import { describe, it, expect, vi, afterEach } from 'vitest';
import { resolveBrowserLanguage } from './index';

const setNavigator = (
  languages: string[] | undefined,
  language: string | undefined,
) => {
  vi.stubGlobal('navigator', { languages, language });
};

describe('resolveBrowserLanguage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns exact match for "en"', () => {
    setNavigator(['en'], 'en');
    expect(resolveBrowserLanguage()).toBe('en');
  });

  it('returns exact match for "zh-TW"', () => {
    setNavigator(['zh-TW'], 'zh-TW');
    expect(resolveBrowserLanguage()).toBe('zh-TW');
  });

  it('prefix-matches "en-US" → "en"', () => {
    setNavigator(['en-US'], 'en-US');
    expect(resolveBrowserLanguage()).toBe('en');
  });

  it('prefix-matches "zh-HK" → "zh-TW" (only supported zh-*)', () => {
    setNavigator(['zh-HK'], 'zh-HK');
    expect(resolveBrowserLanguage()).toBe('zh-TW');
  });

  it('prefers first matching candidate in navigator.languages', () => {
    setNavigator(['fr', 'en-GB', 'zh-TW'], 'fr');
    expect(resolveBrowserLanguage()).toBe('en');
  });

  it('falls back to "en" when no candidate matches', () => {
    setNavigator(['fr', 'de'], 'fr');
    expect(resolveBrowserLanguage()).toBe('en');
  });

  it('falls back to "en" when navigator is absent', () => {
    vi.stubGlobal('navigator', undefined);
    expect(resolveBrowserLanguage()).toBe('en');
  });
});

// Locale-bundle contract: both languages must carry the same key set, so a
// key added to one bundle can never silently fall back in the other.
import en from './locales/en.json';
import zhTW from './locales/zh-TW.json';
import legalEn from './locales/legal.en.json';
import legalZhTW from './locales/legal.zh-TW.json';
import adminEn from '../../admin/src/locales/en.json';
import adminZhTW from '../../admin/src/locales/zh-TW.json';

const flattenKeys = (obj: object, prefix = ''): string[] =>
  Object.entries(obj).flatMap(([k, v]) =>
    v !== null && typeof v === 'object'
      ? flattenKeys(v as object, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  );

describe('locale bundles', () => {
  it('en and zh-TW have identical key sets', () => {
    expect(flattenKeys(zhTW).sort()).toEqual(flattenKeys(en).sort());
  });

  // The legal namespace ships as its own lazily-loaded bundle (see
  // `./legal.ts`), so it is outside the main bundles above and needs the same
  // contract. It matters more here, not less: only the language the reader
  // picked is fetched, so a key present in one language and missing in the
  // other has no loaded bundle to fall back to — it would render as a raw key
  // in the middle of a policy.
  it('legal en and zh-TW have identical key sets', () => {
    expect(flattenKeys(legalZhTW).sort()).toEqual(flattenKeys(legalEn).sort());
  });

  // The admin console is a separate Vite app with its own `admin.*` bundle
  // (the separate admin app), which means it sits outside every check above and had none of
  // its own. It rides the SAME i18n singleton, so a key present in one
  // language and missing in the other renders as a raw key path in the panel.
  // Covered here rather than in an admin-only test file because this is the
  // one place the bundle contract is already expressed.
  it('admin en and zh-TW have identical key sets', () => {
    expect(flattenKeys(adminZhTW).sort()).toEqual(flattenKeys(adminEn).sort());
  });
});
