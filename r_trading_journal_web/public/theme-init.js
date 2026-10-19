// Sets the colour theme — and the up/down price colours — before the page is
// first drawn, so a dark-mode user never sees a white flash, and a red-up
// user never sees green flip to red, while the app loads.
//
// This is a plain, render-blocking script on purpose: the app's module
// scripts run too late for this. It is a separate file (not inline) because
// the Content-Security-Policy only allows scripts from our own origin.
//
// The rules must match `resolveTheme()` in src/utils/theme.ts and
// `resolvePriceColors()` in src/utils/priceColors.ts (checked by
// src/utils/theme.test.ts and src/utils/priceColors.test.ts). The server's
// saved values replace these guesses as soon as the user settings load.
(function () {
  var theme = 'light';
  try {
    if (localStorage.getItem('rtj.theme') === 'dark') theme = 'dark';
  } catch (e) {
    // Storage blocked — fall back to light.
  }
  document.documentElement.setAttribute('data-theme', theme);

  // Price colours: a saved choice wins. With none, red up for Japanese, and
  // for Chinese in mainland China, Taiwan or Macau; green up for the rest.
  var stored = null;
  try {
    stored = localStorage.getItem('rtj.priceColors');
  } catch (e) {
    // Storage blocked — decide from the browser language.
  }
  var redUp = stored === 'up-red';
  if (stored !== 'up-red' && stored !== 'up-green') {
    try {
      var locale = new Intl.Locale(navigator.language).maximize();
      redUp =
        locale.language === 'ja' ||
        (locale.language === 'zh' &&
          ['CN', 'TW', 'MO'].indexOf(locale.region) !== -1);
    } catch (e) {
      // No language or no Intl.Locale — keep green up.
    }
  }
  if (redUp) {
    document.documentElement.setAttribute('data-price-direction', 'up-red');
  }
})();
