/// <reference types="vite/client" />

/**
 * The app's version series, injected by `vite.config.ts` from `package.json`'s
 * `version` field so there is exactly one place to bump it.
 */
declare const __APP_PACKAGE_VERSION__: string;

/**
 * UTC `YYYYMMDDHHmm` of the commit this bundle was built from, resolved and
 * validated by `vite.config.ts` (from CI's `VITE_BUILD_STAMP`, else the local
 * git commit). Always a valid stamp: the build fails rather than defining a
 * placeholder, so no consumer needs an absent case.
 */
declare const __APP_BUILD_STAMP__: string;

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
