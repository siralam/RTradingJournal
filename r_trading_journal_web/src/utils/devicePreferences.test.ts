import { describe, it, expect } from 'vitest';
import {
  consumeFreshLogin,
  markFreshLogin,
  preferencesToAdopt,
} from './devicePreferences';

describe('preferencesToAdopt', () => {
  it('takes each device value the account does not have', () => {
    expect(
      preferencesToAdopt(
        { preferredLanguage: null, theme: null },
        { preferredLanguage: 'zh-TW', theme: 'dark' },
      ),
    ).toEqual({ preferredLanguage: 'zh-TW', theme: 'dark' });
  });

  it('never overrides a value the account already has', () => {
    expect(
      preferencesToAdopt(
        { preferredLanguage: 'en', theme: 'light' },
        { preferredLanguage: 'zh-TW', theme: 'dark' },
      ),
    ).toEqual({});
  });

  it('decides each field on its own', () => {
    expect(
      preferencesToAdopt(
        { preferredLanguage: 'en', theme: null },
        { preferredLanguage: 'zh-TW', theme: 'dark' },
      ),
    ).toEqual({ theme: 'dark' });
  });

  it('saves nothing when the device has no pick', () => {
    expect(
      preferencesToAdopt(
        { preferredLanguage: null, theme: null },
        { preferredLanguage: null, theme: null },
      ),
    ).toEqual({});
  });
});

describe('fresh-login flag', () => {
  it('is true exactly once after a login', () => {
    expect(consumeFreshLogin()).toBe(false);
    markFreshLogin();
    expect(consumeFreshLogin()).toBe(true);
    expect(consumeFreshLogin()).toBe(false);
  });
});
