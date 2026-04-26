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
