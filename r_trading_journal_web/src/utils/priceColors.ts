/**
 * Colours for "up" and "down" — prices, P&L, returns, BUY/SELL.
 *
 * `'up-green'`: green up, red down.
 * `'up-red'`: red up, green down.
 *
 * The choice is saved on the account (`UserSettings.priceColors`). `null`
 * means the user has not chosen; then the browser language decides (see
 * `browserUsesRedUp`). It is shown by setting `data-price-direction="up-red"`
 * on <html>; the `--color-price-up` / `--color-price-down` tokens in
 * `globals.css` swap when it is there. For green up, the attribute is
 * removed.
 *
 * A copy of an explicit choice is kept in localStorage so that
 * `public/theme-init.js` can set it before the page is first drawn (no
 * green-to-red flash). The copy is kept after sign-out, so the signed-out
 * front page shows the same colours. There is no switch on the front page,
 * so the copy only ever comes from an account: unlike the theme, nothing is
 * carried from the device to the account at login.
 *
 * `resolvePriceColors` and `public/theme-init.js` must agree on the rule —
 * the test in `priceColors.test.ts` runs the script and checks that they do.
 */

export type PriceColors = 'up-green' | 'up-red';

export const PRICE_COLORS_STORAGE_KEY = 'rtj.priceColors';

/** Regions where Chinese-language users expect red for up. */
const RED_UP_CHINESE_REGIONS = ['CN', 'TW', 'MO'];

/**
 * Whether a browser language expects red for up: Japanese, or Chinese in
 * mainland China, Taiwan or Macau. Everything else is green up — Hong Kong
 * included, because most HK users trade US stocks.
 *
 * `maximize()` fills in a missing region: plain `zh` → `zh-Hans-CN`,
 * `zh-Hant` → `zh-Hant-TW`, `ja` → `ja-Jpan-JP`.
 */
export function browserUsesRedUp(language: string | undefined): boolean {
  if (!language) return false;
  try {
    const locale = new Intl.Locale(language).maximize();
    if (locale.language === 'ja') return true;
    return (
      locale.language === 'zh' &&
      RED_UP_CHINESE_REGIONS.includes(locale.region ?? '')
    );
  } catch {
    // Not a valid language tag.
    return false;
  }
}

/** Turn the saved choice into the colours to show. */
export function resolvePriceColors(
  preference: PriceColors | null | undefined,
  language: string | undefined = navigator.language,
): PriceColors {
  if (preference === 'up-green' || preference === 'up-red') return preference;
  return browserUsesRedUp(language) ? 'up-red' : 'up-green';
}

/** Show `preference` now, and remember it on this device for the next load. */
export function applyPriceColors(preference: PriceColors | null): void {
  const root = document.documentElement;
  if (resolvePriceColors(preference) === 'up-red') {
    root.dataset.priceDirection = 'up-red';
  } else {
    delete root.dataset.priceDirection;
  }
  try {
    // An explicit 'up-green' is stored too: it must beat a red-up browser
    // language on the next load.
    if (preference) {
      localStorage.setItem(PRICE_COLORS_STORAGE_KEY, preference);
    } else {
      localStorage.removeItem(PRICE_COLORS_STORAGE_KEY);
    }
  } catch {
    // Storage can be blocked (private mode). The colours still apply for
    // this page; only the no-flash copy for the next load is lost.
  }
}
