// Sets the colour theme before the page is first drawn, so a dark-mode user
// never sees a white flash while the app loads.
//
// This is a plain, render-blocking script on purpose: the app's module
// scripts run too late for this. It is a separate file (not inline) because
// the Content-Security-Policy only allows scripts from our own origin.
//
// The rule must match `resolveTheme()` in src/utils/theme.ts
// (checked by src/utils/theme.test.ts). The server's saved value replaces
// this guess as soon as the user settings load.
(function () {
  var theme = 'light';
  try {
    if (localStorage.getItem('rtj.theme') === 'dark') theme = 'dark';
  } catch (e) {
    // Storage blocked — fall back to light.
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
