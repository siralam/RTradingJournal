# Onboarding Revamp — Progress Tracker

Source of truth for the multi-session onboarding/auth revamp. Update this file in every commit that advances the rollout.

## Goal

Replace the existing tab-based LoginPage (`r_trading_journal_web/src/components/LoginPage.tsx`) with the unified, single-card onboarding flow from the design bundle. Tighten backend so every account has a verified email, add per-account login lockout, and introduce a trusted-device + CAPTCHA fast-path that eliminates account enumeration.

## Phase 12 — autonomous-mode contract (added 2026-05-26)

The user authorised autonomous execution of Phase 12 sub-phases. Per-sub-phase loop:

1. Build the sub-phase scope (single concern per commit).
2. Run lint + format + build + tests until all green.
3. Update this tracker — mark the row DONE (no longer "awaiting review" — review is in-loop) and update Phase 12 status if all sub-phases are done.
4. Run `/code-review-loop` (NOT `/code-review`). The loop self-terminates when no critical / important findings remain. Apply fixes inside the loop.
5. Run `/commit` directly when the loop terminates. No pause for explicit approval.
6. Continue to the next sub-phase.

This OVERRIDES the global "pause before every commit" rule from auto-memory for Phase 12 specifically. Other workstreams still default to pause-before-commit.

## Compaction guide — what MUST survive the next auto-compact

If you (the next session) inherit a compacted summary, you need:

- **This tracker** — the Phase table is the source of truth for what's shipped vs pending. Read `Phase plan` + `Decisions taken` + this autonomous-mode contract section.
- **`CLAUDE.md`** — project-wide conventions (TanStack Query, semantic Tailwind tokens like `bg-destructive-soft` / `text-fg-muted`, no `any`, `??` not `||`, lint-format gates, mobile-responsive requirement, i18n parity en + zh-TW).
- **Wire-format table** — endpoints, bodies, codes — defined in `Phase plan` row 12 below.
- **Atoms inventory** — `src/components/auth/atoms/{ObBrand,ObBanner,ObHelp,ObStrengthMeter,ObOtpInput,ObPasswordInput}.tsx` + `index.ts`. Pure Tailwind + project semantic tokens. lucide-react icons. i18n keys under `auth.onboarding.*`. Tests live in `ObOtpInput.test.tsx` (18 cases). Password-policy + parity tests in `src/utils/password-policy.ts` + `.test.ts` (53 cases).
- **Foundations** — `src/utils/turnstile.ts` (singleton loader + invisible widget mount, no-op when `VITE_TURNSTILE_SITE_KEY` unset), `src/utils/api/auth.ts` (8 onboarding wrappers all `credentials: 'include'`).
- **Design bundle** — `https://api.anthropic.com/v1/design/h/jBbyKOchkl14AjZ5co8e5A?open_file=Onboarding.html`. WebFetch returns gzip — `tar -xzf` the binary at `/Users/sira/.claude/projects/-Users-sira-Documents-repos-r-trading-journal/.../tool-results/webfetch-*.bin` (or re-fetch). Canonical files: `Onboarding.html`, `onboarding-app.jsx`, `onboarding-card.jsx`, `onboarding.css`. Read `onboarding-card.jsx` first — has the full state machine + screen layouts.

What can be dropped:
- Round-by-round code-review findings (closed; tracker rows summarise outcomes).
- Per-commit hash / message lists (git log + this tracker reconstruct them).
- Discarded findings, debug dead-ends, and intermediate atom file revisions.

## Source design

`Onboarding.html` + `onboarding-app.jsx` + `onboarding-card.jsx` + `onboarding.css` + `onboarding-page.css`, extracted from the design bundle at `https://api.anthropic.com/v1/design/h/apwlZKAitVTWyGtIWzF17Q?open_file=Onboarding.html`. Local extract path (ephemeral): `/tmp/design_extract/rportfolio/project/`.

Read `onboarding-card.jsx` first when resuming — it is the canonical spec for screen layout, copy, password strength meter, OTP input behaviour, and error/lockout banners.

### Design at a glance — five screens, one card

| Screen | Purpose | Key UI elements |
|---|---|---|
| `email` | Unified entry — single email field | Email input + Continue button + "or" + Continue with Google + Terms/Privacy legal line |
| `otp` | 6-digit email verification | Six segmented inputs, auto-submit on fill, resend with visible cooldown, attempts-left error, locked banner |
| `password-setup` | New user sets password after OTP | Password input + show/hide eye + 4-segment strength bar + 4-item checklist (8+, letter, digit, special) + confirm field with live match/mismatch |
| `password-entry` | Returning user enters password | Password + inline Forgot-password link, attempts-left error, lock banner with reset suggestion |
| `success` | Brief checkmark before redirect | Just the checkmark + "Loading your portfolio…" |

Allowed password specials per design (subset of backend's wider allowed set): `!@#$%^&*()_+-=[]{};':"\`. The web component's validator must match the backend's `is-strong-password.validator.ts` exactly — currently the backend allows more specials (`|,.<>/?~``), so either the web meter mirrors the full set or the backend tightens. **Decision pending — see Open questions.**

## Decisions taken (DO NOT re-litigate without owner)

1. **Unified email-first flow.** Single email field decides path — no tabs.
2. **Trusted-device + CAPTCHA + async-OTP routing.** Replaces a naive `/auth/email-exists` enumeration endpoint:
   - Validate Cloudflare Turnstile token; bad score → identical generic response (no separate error). Don't hit DB.
   - Trusted-device cookie present + matches a real user with a password → `{ path: 'password' }`.
   - Otherwise → `{ path: 'otp' }`. Generic copy: "If an account exists, an OTP has been sent."
   - When the user exists, OTP send is enqueued **after** the response is returned (fire-and-forget). User lookup runs in both branches so response wall-clock is constant.
3. **Existing user, new device flow.** OTP only proves email control; user must still enter their password on the next screen. Trusted-device cookie is minted on **password success**, not on OTP success. Defends against an attacker who controls the inbox but not the password.
4. **Per-account login lockout.** 5 failed `/auth/login` attempts → 120s lock on the account. Stored on `User`. Surfaced in 401 body so the UI can render attempts-left / lock countdown. IP throttle stays in addition.
5. **Drop the name field at signup.** Display name defaults to the email local-part; user edits in Settings → Profile if they want.
6. **OTP timings.** 6-digit code, 10-minute TTL, 30s resend cooldown, 5 wrong → 60s soft lock.
7. **CAPTCHA provider: Cloudflare Turnstile.** Env: `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`. No-op (allow) when unset, so local dev keeps working.
8. **Trusted-device cookie.** Name `r_tj_td`, HTTP-only, Secure, SameSite=Lax, **90-day sliding TTL** (refresh on each successful use). One row per device per user in `TrustedDevice`. Revocation: settings page (future) or DB.
9. **Cookie validation rule.** The cookie binds to a `userId`. On `/auth/email-status`, "valid cookie" means: cookie verifies AND the `userId` in the cookie matches the user looked up by the submitted email AND that user has a local password. If they don't match, the cookie is **ignored** (not deleted) and we fall through to the OTP path — so typing a different email on the same device doesn't unlock the wrong account.
10. **OTP verify branches on existence, not on intent.** A single endpoint serves both signup and new-device step-up:
    - User doesn't exist → return short-lived `signupToken` (≈10 min); frontend shows password-setup.
    - User exists → return short-lived `loginToken` (≈10 min); frontend shows password-entry, then `/auth/login` consumes the token to authorise the device for this session. After password success the trusted-device cookie is minted.
11. **`POST /auth/signup` replaces `POST /users/signup`.** Consumes a `signupToken`. No name field. Old endpoint deleted. Preserves the invariant: every account has a verified email. Existing pre-revamp accounts will go through the OTP path once on first login post-rollout (one-time re-verification — no migration script needed).
12. **Confident OTP-screen copy stays.** Design's "We sent a 6-digit code to {email}" is shown even when no real code was sent (bot rejection / CAPTCHA fail). Bots aren't reading the page; the constant-time response is the actual defence.
13. **OTP is sent for ANY email, registered or not** (2026-05-27 — supersedes the earlier "user-exists only" gate). The original anti-enumeration design withheld the OTP for unknown emails, but that gate broke signup — new users could never receive a code. The actual anti-enumeration defences (identical response shape `{path:'otp'}`, fire-and-forget timing, identical UI copy) all hold regardless of whether the OTP is sent. An attacker probing unknown emails still can't tell registration state because they don't own the probed inbox and never see the OTP. Email-bombing risk on third-party inboxes is mitigated by the CAPTCHA gate, per-email 30s resend cooldown inside `EmailOtpService.start()`, and per-IP throttle. Same flow as Google / Auth0 / Microsoft signup. Applies to both `/auth/email-status` and `/auth/email-otp/resend`.
14. **`/auth/logout` does NOT revoke the trusted-device row or clear the cookie** (2026-05-27 — supersedes the earlier "logout revokes" behavior added in Phase 12.8). Industry-norm (Google, Microsoft, Apple, GitHub): logging out of a session does not un-trust the device — only "sign out other sessions", password reset, and change-password revoke trust. The previous design forced OTP on every sign-in after explicit logout, which made the "trusted device" affordance feel broken to users testing the round-trip flow. Lost-device recovery still works via the existing `/auth/sign-out-other-sessions` and password-reset endpoints (both revoke ALL trusted devices for the user). Three reducer tests guard the new contract in `auth.service.spec.ts > AuthService.logout`.

## Phase plan

Each phase = one PR cycle, one commit per submodule + parent pointer bump, then move to the next. Steps 1–11 are backend. Step 12 is the frontend rewrite. Each is independently shippable.

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | `@fastify/cookie` registration + `TrustedDevice` Prisma model + `TrustedDeviceService` (mint / validate-and-rotate / revoke). No endpoints yet — pure infra. | DONE (awaiting review) |
| 2 | `CaptchaService` for Cloudflare Turnstile. Module, env vars, dev-mode no-op. Unit tests with fetch mock. | DONE (awaiting review) |
| 3 | `EmailVerificationCode` Prisma model + `EmailOtpService` (generate, bcrypt-hash, 10-min TTL, attempts tracking, 30s send cooldown, 5-fail soft lock). | DONE (awaiting review) |
| 4 | `email-otp.template.ts` mail template — `en` + `zh-TW`. Added `MailService.sendEmailOtp` + `sendPasswordResetEmail` domain helpers (Pattern B — `MailService` now owns the render-and-dispatch chain so callers don't import `templates/*` directly; chosen over inline render to give future transversal features one chokepoint). Migrated `PasswordResetService` for symmetry. | DONE (awaiting review) |
| 5 | `POST /auth/email-status` — orchestrator: CAPTCHA → user lookup (gated on captcha for denial-of-wallet) → trusted-device validate ALWAYS runs when cookie is supplied (constant-time anti-enumeration: validate's DB cost would otherwise leak email existence) → async OTP enqueue (user-exists only) → response. | DONE (awaiting review) |
| 6 | `POST /auth/email-otp/verify` — branches on existence: `signupToken` vs `loginToken`. Uses HS256 short-lived tokens signed with `JWT_SECRET` (audience `onboarding:signup` / `onboarding:login-step-up`). Shared audience/TTL constants in `src/auth/onboarding-tokens.ts`. JwtStrategy hardened to reject any token carrying an `aud` claim (token-class confusion defence). | DONE (awaiting review) |
| 7 | `POST /auth/email-otp/resend` — CAPTCHA → user lookup → fire-and-forget `dispatchOtpSend`. Returns 204 regardless of email existence / cooldown / lock state (constant-time anti-enumeration); frontend manages its own 30s resend-button cooldown timer client-side. | DONE (awaiting review) |
| 8 | `POST /auth/signup` — consumes `signupToken` (audience-scoped JWT verify + email-match gate), creates User + UserSettings + Portfolio + Balances via refactored `usersService.create` (name now optional, defaults to email local-part), mints trusted-device cookie via `reply.setCookie` with shared `trustedDeviceCookieOptions(isProd)` helper, returns AuthResponseDto. Legacy `POST /users/signup` + `UsersController` deleted. | DONE (awaiting review) |
| 9 | Per-account login lockout (`User.failedLoginAttempts INT @default(0)` + `User.lockedUntil DateTime?` — migration applied). `validateUser` runs the state machine: increments on fail, locks after 5 (counter resets to 0 so post-lock window starts fresh), refuses without bcrypt while `lockedUntil > now`, clears state on success. New `AuthService.signIn` orchestrator enforces device-trust gate (trusted-device cookie OR `loginToken`) and mints a fresh cookie on every success. `/auth/login` reads cookie + UA, sets cookie on success, surfaces `ACCOUNT_LOCKED` / `NEW_DEVICE_OTP_REQUIRED` / `attemptsLeft` in the 401 body. **Soft prerequisite on Phase 12:** a pre-Phase-12 SPA will surface `NEW_DEVICE_OTP_REQUIRED` as a generic error on first sign-in from a fresh browser — deploy together OR communicate the "all users must complete one OTP after rollout" UX in release notes. | DONE (awaiting review) |
| 10 | Wire trusted-device cookie minting into `/auth/google` success path. Extracted shared `extractCappedUserAgent` + `writeTrustedDeviceCookie` controller helpers so signup / login / googleLogin all use the same UA-cap (512 chars) + cookie-options shape. New `AuthService.loginViaGoogle` always mints (no device-trust gate — the Google ID-token verification at `signInOrSignUp` IS the proof of email control, distinct from `signIn` which gates on cookie OR loginToken). **Accepted trade-off:** a Google-authenticated sign-in skips both the device challenge AND the per-account lockout (Phase 9). A stolen-but-still-valid Google ID token used once mints a 90-day trusted-device row, bypassing the new-device gate for future logins on that browser. Window bounded by Google's ID-token TTL (~1 h) and any Google session compromise is already catastrophic. Deleted the now-orphaned `AuthService.login(user)` helper to prevent a future contributor from grabbing it and bypassing both the device-trust gate and cookie-mint. | DONE (awaiting review) |
| 11.5 | **Cross-phase final review fixes** (post-Phase-11 holistic audit). Critical: (a) revoke `TrustedDevice` rows on password-reset / change-password / sign-out-other-sessions (90-day device trust survived every remediation flow); (b) new `POST /auth/logout` clears the cookie + revokes the matched device row (HttpOnly means the SPA can't do it client-side); (c) `docker-compose.yml` now wires `COOKIE_SECRET`, `TURNSTILE_*`, `GOOGLE_CLIENT_ID`, `RESEND_*`, `WEB_BASE_URL`, `NODE_ENV=production` (without `TURNSTILE_SECRET`, CaptchaService silently accepted every token, disabling the whole anti-enumeration defence). Important: (d) `ForgotPasswordDto.email` `@Transform` normalisation (mixed-case users would silently lose reset emails); (e) `/auth/login` timing-pad — dummy bcrypt on unknown-email + locked branches eliminates the 60ms vs 1ms enumeration signal; (f) `signOutOtherSessions` now accepts a Google ID token for federated-only users (mirrors changePassword's pattern); (g) `signIn` now requires loginToken's `email` claim AND `sub` to match the user (defense-in-depth symmetric with the signup gate). 605 unit tests + 5 e2e tests. | DONE |
| 11 | Backend acceptance — slim controller-only e2e harness through Fastify (`test/onboarding.acceptance.e2e-spec.ts`). 5 tests cover the framework-integration layer that unit tests can't reach: `@Transform` normalising email through ValidationPipe, DTO validation rejecting malformed OTP code, wire-format 401 body for OTP_LOCKED with `lockedUntil`, `Set-Cookie` header actually written on login success (HttpOnly / SameSite=Lax / Max-Age=7776000 attributes asserted), 401 + `attemptsLeft` on wrong password. **Scope reduction:** the full multi-call "5 onboarding paths" with real DB was deferred — bootstrapping AppModule pulls in scheduled stock-refresh / crypto-refresh services that prevent Jest from exiting cleanly. Full real-DB e2e harness is a separate infrastructure project covered by the existing "real-DB test harness" P3 TODO. The 599 unit tests cover the orchestrator branches exhaustively. | DONE (awaiting review) |
| 12 | **Frontend rewrite of `LoginPage.tsx`** using the design's card structure. Nine sub-phases (12.1–12.9) all shipped. | DONE |
| 12.1 | **Foundations** (no UI). `src/utils/turnstile.ts` (script loader + invisible-widget mount helper, no-op when `VITE_TURNSTILE_SITE_KEY` unset). `src/utils/password-policy.ts` (mirror of backend `is-strong-password.validator.ts` — exported `MIN/MAX`, `ALLOWED_SPECIAL_CHARS`, regex constants, `scorePassword` + `isStrongPassword`). `RequestOptions.credentials?: RequestCredentials` opt-in flag on `apiClient` for cookie-bearing endpoints. Eight new `api/auth.ts` wrappers all with `credentials: 'include'`: `emailStatus`, `verifyOtp`, `resendOtp`, `signupWithToken`, `loginWithOptionalToken`, `logout`, `forgotPassword`, `resetPassword`. Existing `signup`/`login` wrappers left in place (still imported by the dead tab-based LoginPage — they'll be deleted in 12.8 alongside the UI rewrite). | DONE |
| 12.2 | **Composition atoms** in `src/components/auth/atoms/`. Six files, pure Tailwind + project semantic tokens — no custom CSS. `ObBrand`, `ObBanner` (info/error/lock variants — error/lock get `role="alert"`, info has no live region), `ObHelp` (neutral/error/success — error gets `role="alert"`), `ObStrengthMeter` (4-segment bar with explicit score-0 arm + opacity-differentiated score-3 vs score-4 + 4-item checklist, consumes `scorePassword`), `ObOtpInput` (6 segmented inputs; `prevLockedRef`-driven refocus on unlock independent of value; `lastFiredValueRef` dedupe for `onComplete`; paste-of-LENGTH fills from box 0; handles select-replace clear via `target.value === ''`; 18 unit tests), `ObPasswordInput` (input + keyboard-tabbable eye toggle with focus ring; caller MUST set `autoComplete`). i18n keys under `auth.onboarding.*` (strength meter copy, show/hide labels, OTP group + per-digit aria-labels) in both `en.json` + `zh-TW.json`. Atoms layer passed a 4-round `/code-review-loop` (13 fixes applied across the rounds). | DONE |
| 12.3 | **State machine + dispatcher + skeleton screens**. `src/components/auth/useOnboarding.ts` — reducer-based state machine with discriminated `OnboardingAction` union, 1-second tick effect for cooldown/lock countdown, 6-second banner auto-clear. State carries `screen`, `email`, `password`, `confirm`, `otp`, `signupToken`, `loginToken`, `loading`, `resendCooldownSec`, `lockedUntilMs`, `emailError`, `otpError`, `pwError`, `otpAttemptsLeft`, `pwAttemptsLeft`, `banner`, `mustUseGoogle`. `goTo*` transitions reset `mustUseGoogle` and `banner`. `setOtpError` clears the OTP (short re-type), `setPwError` preserves password (longer re-type) — asymmetry commented. `OnboardingCard.tsx` dispatcher uses an exhaustive `switch` so adding a new `Screen` literal triggers a compile error until handled. Layout: `flex min-h-screen flex-col overflow-y-auto` outer + `mx-auto my-auto` card — auto-margins centre on tall viewports and clamp to 0 on overflow so the card top stays reachable on mobile keyboard. Five screen skeletons (`EmailScreen`, `OtpScreen`, `PasswordSetupScreen`, `PasswordEntryScreen`, `SuccessScreen`) — all empty placeholders except `SuccessScreen` which renders the i18n'd checkmark. 27 reducer unit tests. Passed a 4-round `/code-review-loop` (8 fixes). | DONE |
| 12.4 | **EmailScreen wired**. Full screen layout: title/subtitle + email input (with `aria-describedby` to error message) + Continue button + "or" divider + GoogleSignInButton + Terms/Privacy legal line (via `<Trans>` with placeholder `href="#"` mirroring AppFooter precedent). Turnstile invisible widget mounted on first render via `widgetPromiseRef` so submit `await`s the mount before executing — no null-token race in prod. `onLogin: (token) => void` prop threaded through `OnboardingCard` → screens that complete auth (Email Google branch, Setup, Entry). Google branch: `googleSignIn(idToken)` → `onLogin(accessToken)` → `goToSuccess`. Email branch: `emailStatus({email, captchaToken})` → branch on `path` to `goToOtp` or `goToPasswordEntry`. Trim guard on Continue. i18n keys under `auth.onboarding.email.*` in `en` + `zh-TW`. Passed 3-round `/code-review-loop` (6 fixes). | DONE |
| 12.5 | **OtpScreen wired**. Composes `ObOtpInput` + `ObBanner` (lock variant) + `ObHelp`. Back arrow at top → `back` action. Title/subtitle with `{email}` interpolation. Lock banner with per-second countdown (local `useEffect` interval that reads `Date.now()` inside the effect — React 19's `react-hooks/refs` rule blocks impure render-time reads). Verify on auto-submit when 6th digit lands: `verifyOtp` → branch on `kind` (`signup` → `goToPasswordSetup` with `signupToken`; `login` → `goToPasswordEntryWithLoginToken` with `loginToken`). 401 parsing: `OTP_EXPIRED` / `OTP_LOCKED` / default `INVALID_OTP`; `attemptsLeft` (incl. 0) and `lockedUntil` ISO8601 → `lockedUntilMs`. Resend (`resendOtp`) starts 30s cooldown immediately via new `setResendCooldown` reducer action so double-click can't double-issue; backend always 204 (anti-enumeration); banner shown regardless of transport outcome per the constant-time contract. Verifying row wrapped in `role="status" aria-live="polite"`. i18n keys under `auth.onboarding.otp.*` in `en` + `zh-TW` with plurals for `attemptsLeft`. Passed 2-round `/code-review-loop` (2 fixes). | DONE |
| 12.6 | **PasswordSetupScreen wired**. Composes 2× `ObPasswordInput` (password + confirm, both `autoComplete="new-password"`) + `ObStrengthMeter` + live confirm-match/mismatch indicators (`ObHelp` success/error wrapped in `role="status" aria-live="polite"` for SR). Hard-fail inline errors for too-long (>128) and disallowed-char input, surfaced above the meter — submit button stays disabled while hard-fail is active. Defensive mount-time `useEffect` bounces back to email if `state.signupToken === null` (route bug / hot-reload safety net). `aria-describedby` uses space-separated multi-ID so both error and strength meter describe the field. Submit → `signupWithToken({email, password, signupToken})` → `onLogin(accessToken)` → `goToSuccess`. Error handling: 401 `INVALID_SIGNUP_TOKEN` / `SIGNUP_TOKEN_EMAIL_MISMATCH` and 409 (email taken) both `back` + explanatory banner (order matters — banner must be last so `back`'s state reset doesn't wipe it; commented). Other errors → inline `setPwError`. i18n keys under `auth.onboarding.passwordSetup.*` in `en` + `zh-TW`. Passed 2-round `/code-review-loop` (4 fixes). | DONE |
| 12.7 | **PasswordEntryScreen wired**. Returning-user password screen. Reached via trusted-device fast path (`state.loginToken === null`) or new-device step-up after OTP (`state.loginToken !== null`). Back arrow. Title "Welcome back" + subtitle with `{email}`. Lock banner with per-second countdown (same pattern as OtpScreen). Password input + inline "Forgot password?" link to the right. Submit → `loginWithOptionalToken({email, password, loginToken?})`. **401 branching**: `ACCOUNT_LOCKED` → lock banner via `lockedUntilMs` + `attemptsLeft: null` (clear stale counter; lock banner is canonical); `NEW_DEVICE_OTP_REQUIRED` → `back` + info banner (cookie/token race recovery); `USE_GOOGLE_LOGIN` → `setMustUseGoogle(true)` + clear password; bare 401 → inline `pwError` + attemptsLeft. **Forgot password**: optimistic banner dispatched FIRST, then fire-and-forget `forgotPassword(email)` — removes any client-side timing correlation. **mustUseGoogle branch**: form is unmounted, replaced by a `role="status" aria-live="polite"` message + GoogleSignInButton → `googleSignIn(idToken)` → `onLogin` → `goToSuccess`. i18n keys under `auth.onboarding.passwordEntry.*` in `en` + `zh-TW` with plurals for `attemptsLeft`. Passed 3-round `/code-review-loop` (4 fixes). | DONE |
| 12.8 | **SuccessScreen redirect + route integration + logout wiring**. `goToSuccess` action now carries `accessToken: string`; reducer stores it on new `pendingAccessToken` state field (cleared on every other `goTo*` for hygiene). Email Google branch, PasswordSetup, and PasswordEntry now `dispatch goToSuccess({accessToken})` instead of calling `onLogin` synchronously — defer is necessary because React batches the auth-update with the dispatch and `LoginRoute`'s `<Navigate>` would fire before SuccessScreen renders. `SuccessScreen` `useEffect` schedules `onLogin(token)` after 600ms hold so the user sees the checkmark; defensive null-token bounce dispatches `back` + error banner. `App.tsx` `LoginRoute` swapped from `<LoginPage>` to `<OnboardingCard onLogin={handleLogin}>`. Legacy `LoginPage.tsx` deleted. Legacy `signup` + `login` API wrappers deleted from `api/auth.ts` and barrel; `PasswordPanel.tsx` migrated to `loginWithOptionalToken`. `useAuth.handleLogin` / `handleLogout` / `rotateToken` wrapped in `useCallback` so SuccessScreen's deferred-onLogin effect doesn't re-fire on parent re-renders. `useAuth.handleLogout` now fire-and-forgets `api.logout()` (apiClient reads bearer synchronously when building headers, before local clear). i18n: added `successMissingToken` key in `en` + `zh-TW`. Passed 2-round `/code-review-loop` (3 fixes). | DONE |
| 12.9 | **Final polish pass**. i18n parity audit between en/zh-TW — 716 keys each (fixed pre-existing `positions.deletePosition` gap in zh-TW). Stale `LoginPage` JSDoc/comment references swept from `src/utils/google.ts`, `GoogleSignInButton.tsx`, `useAuthMutations.ts`. Mobile layout sanity-checked: card `max-w-[400px]` + `px-5 py-8` outer leaves 287px usable inside at 375px viewport, OTP's 6 boxes fit at ~280px. **Final-review fixes**: (a) new atomic `backWithBanner` reducer action replaces 5 fragile `back` + `setBanner` two-dispatch pairs (PasswordSetup ×3, PasswordEntry ×1, SuccessScreen ×1) — eliminates the order-dependent banner-wipe bug class entirely; (b) `setPassword('')` on ACCOUNT_LOCKED so the wrong-credential doesn't linger in autofill / SR caches behind the disabled field; (c) `tRef` in SuccessScreen so a mid-hold language change doesn't extend the 600ms timer; (d) explicit `path === 'otp'` branch in EmailScreen with DEV warn on backend contract drift (no silent misroute); (e) OTP error row suppressed when `isLocked` (lock banner is canonical, no duplication); (f) 5 new reducer tests (backWithBanner, setPwError null vs undefined preservation, pendingAccessToken clearing, goToSuccess token storage). 282 tests total. Passed 2-round final `/code-review-loop` (6 fixes). | DONE |

## Technical design — backend

### Prisma additions

```prisma
model User {
  // ... existing fields ...
  failedLoginAttempts Int       @default(0)
  lockedUntil         DateTime?
  trustedDevices      TrustedDevice[]
  // Existing relations preserved.
}

model TrustedDevice {
  id          String   @id @default(uuid())
  userId      String
  // SHA-256 hash of the opaque random token stored in the cookie.
  // Never store the raw token. On validation we hash the cookie value
  // and compare. Cookie format: `<deviceId>.<rawToken>` so we can look
  // up by id first (indexed) then constant-time-compare the hash.
  // SHA-256 (not bcrypt) because the raw token is 32 bytes of CSPRNG
  // entropy — brute force is infeasible regardless of hash cost, and
  // bcrypt would add ~100ms to every email-status request that ships a
  // valid cookie. Mirrors PasswordResetToken's hashing strategy.
  tokenHash   String
  userAgent   String?
  lastUsedAt  DateTime @default(now())
  createdAt   DateTime @default(now())
  expiresAt   DateTime
  revokedAt   DateTime?
  user        User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([expiresAt])
}

model EmailVerificationCode {
  id              String    @id @default(uuid())
  // Lowercased email — the verification target. Not a foreign key
  // because we issue codes for emails that may not yet correspond to
  // a User row (signup path).
  emailLowercase  String
  codeHash        String    // bcrypt hash of the 6-digit code
  expiresAt       DateTime  // issuedAt + 10 minutes
  attempts        Int       @default(0)
  // Set when attempts hits MAX_ATTEMPTS (5). The row is also marked
  // consumedAt at the same moment so the user must resend; the
  // lockedUntil field exists so the resend endpoint can refuse before
  // the 60s window elapses (Phase 7).
  lockedUntil     DateTime?
  lastSentAt      DateTime  @default(now())
  consumedAt      DateTime?
  createdAt       DateTime  @default(now())

  // At most one active (unconsumed, unexpired) code per email at a time;
  // resend supersedes the prior row by marking it consumed.
  @@index([emailLowercase, consumedAt])
  @@index([expiresAt])
}
```

Migration name suggestion: `add_onboarding_trusted_device_otp_lockout`. Run via `npx prisma migrate dev --name ...` locally; production runs `prisma migrate deploy` automatically per DEPLOY.md.

### Cookie format and validation

- Cookie name: `r_tj_td`
- Cookie value: `<TrustedDevice.id>.<rawToken>` where `rawToken` is 32 bytes of CSPRNG hex (64 chars). The id prefix is a fast index lookup; the bcrypt comparison verifies the raw token.
- Cookie attributes: `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=7776000` (90 days). `Secure` is required in production; relaxed in dev when `NODE_ENV !== 'production'` so it works over `http://localhost`.
- Validation flow (`TrustedDeviceService.validate(cookieValue, userId)`):
  1. Split on `.` — reject if malformed.
  2. Look up `TrustedDevice` by id, filtering `revokedAt IS NULL` and `expiresAt > now`.
  3. If `device.userId !== userId` → reject (do not delete; the cookie may be valid for a different identity).
  4. Compute `sha256(rawToken)` and constant-time-compare with `device.tokenHash` — reject on mismatch.
  5. Touch `lastUsedAt = now`, extend `expiresAt = now + 90d` (sliding refresh), persist.
- Minting flow (`TrustedDeviceService.mint(userId, userAgent)`):
  1. Generate raw token (32 bytes CSPRNG, base64url-encoded), SHA-256-hash it, insert row with `expiresAt = now + 90d`.
  2. Return cookie value `<id>.<rawToken>` for the controller to set as a cookie header.
- Revocation: nullable `revokedAt`. Future settings UI will list and revoke. Not in scope for this phase.

### `/auth/email-status` orchestrator (Phase 5)

```ts
// Pseudocode — actual TS lands in Phase 5.
async emailStatus(body: { email; captchaToken }, cookie: string | null) {
  // 1. CAPTCHA — generic fallback if it fails.
  const captcha = await this.captcha.verify(body.captchaToken, requestIp);
  // 2. Always look up user (constant-time DB hit).
  const user = await this.users.findByEmail(body.email.toLowerCase());
  // 3. Trusted-device fast path — only if captcha passed AND cookie valid AND user has password.
  if (captcha.ok && cookie && user?.password) {
    const trusted = await this.trustedDevices.validate(cookie, user.id);
    if (trusted) return { path: 'password' };
  }
  // 4. Default: OTP path. Fire-and-forget OTP send if the user exists.
  if (captcha.ok && user) {
    void this.emailOtp.startForUser(user.email); // returns immediately
  }
  return { path: 'otp' };
}
```

Notes:
- The `void` ensures the OTP DB write + email send happens after the HTTP response is flushed. The fastify response cycle isn't blocked.
- If captcha fails, we still return `{ path: 'otp' }` (generic). Frontend then renders the OTP screen; user can't make progress because no code was sent. Acceptable — bots are stuck either way.
- The user-exists DB lookup is the same query in both branches. Hashing/bcrypt is NOT done here (no password is checked) so timing is dominated by a single indexed Postgres lookup.
- **`remoteIp` source for `captcha.verify`:** pass `req.ip` (Fastify parses it correctly because `main.ts` registers `FastifyAdapter({ trustProxy: true })` — see `DEPLOY.md` for the Caddy proxy chain). Do NOT pass raw `X-Forwarded-For` header — that's often a comma-list and Turnstile will silently reject malformed `remoteip` values, surfacing as a fake captcha failure.

### OTP verify endpoint contract (Phase 6)

```
POST /auth/email-otp/verify
Body: { email: string, code: string }
Response 200:
  - { kind: 'signup',  signupToken: string }     // when no User row exists
  - { kind: 'login',   loginToken: string }      // when User exists
Response 401: { code: 'INVALID_OTP' | 'OTP_EXPIRED' | 'OTP_LOCKED', attemptsLeft?: number, lockedUntil?: ISO8601 }
```

`signupToken` / `loginToken` are short-lived (10 min) HS256 JWTs signed with `JWT_SECRET`, distinguished by `aud`:
- `aud: 'onboarding:signup'`, payload `{ email }` — consumed by `POST /auth/signup`.
- `aud: 'onboarding:login-step-up'`, payload `{ sub: userId, email }` — consumed by `POST /auth/login` as an alternative to the trusted-device cookie. Validates the new-device sign-in.

### `/auth/login` extensions (Phase 9)

- Accepts optional `loginToken` in body. If present and valid (aud `onboarding:login-step-up`, matches `sub` → user-by-email), it allows the login to proceed even from an untrusted device. Without it AND without a valid trusted-device cookie, the login is rejected with `code: 'NEW_DEVICE_OTP_REQUIRED'` so the frontend can route back to the OTP screen.
  - **Subtle:** This means `/auth/email-status` MUST always route untrusted devices through OTP, even if the user knows their password. Without that, the frontend would never collect the `loginToken` and would dead-end on the password screen. The frontend should never call `/auth/login` for an untrusted device without first obtaining a `loginToken` via `/auth/email-otp/verify`.
- On failed credentials, increment `failedLoginAttempts`. If `>= 5`, set `lockedUntil = now + 120s` and reset the counter to 0 so a fresh 5-strike window starts after the lock expires.
- On success: reset `failedLoginAttempts = 0`, clear `lockedUntil`, mint trusted-device cookie, return `AuthResponseDto` as today.
- 401 response body extends to include `attemptsLeft?: number` and `lockedUntil?: ISO8601`.

### Files we expect to add / modify (backend)

```
r_trading_journal_backend/
├── prisma/
│   ├── schema.prisma                                # User additions + TrustedDevice + EmailVerificationCode
│   └── migrations/<ts>_add_onboarding_trusted_device_otp_lockout/
├── src/
│   ├── main.ts                                      # Register @fastify/cookie with COOKIE_SECRET
│   ├── auth/
│   │   ├── auth.controller.ts                       # New endpoints + extended /login
│   │   ├── auth.service.ts                          # Lockout logic + loginToken consumption
│   │   ├── trusted-device/
│   │   │   ├── trusted-device.module.ts
│   │   │   ├── trusted-device.service.ts            # mint / validate / revoke
│   │   │   └── trusted-device.service.spec.ts
│   │   ├── captcha/
│   │   │   ├── captcha.module.ts
│   │   │   ├── captcha.service.ts                   # Turnstile siteverify
│   │   │   └── captcha.service.spec.ts
│   │   ├── email-otp/
│   │   │   ├── email-otp.module.ts
│   │   │   ├── email-otp.service.ts                 # start / verify / resend / hashing
│   │   │   └── email-otp.service.spec.ts
│   │   └── dto/
│   │       ├── email-status.dto.ts
│   │       ├── email-otp-verify.dto.ts
│   │       ├── email-otp-resend.dto.ts
│   │       └── signup.dto.ts                        # new, replaces create-user.dto for the onboarding path
│   ├── mail/
│   │   └── templates/
│   │       └── email-otp.template.ts                # en + zh-TW
│   └── users/
│       ├── users.controller.ts                      # Remove POST /users/signup
│       └── (other files unchanged)
└── .env.example                                    # Add TURNSTILE_*, COOKIE_SECRET
```

### Environment variables (additions)

| Var | Purpose | Required? |
|---|---|---|
| `TURNSTILE_SITE_KEY` | Cloudflare Turnstile public site key (also exposed to frontend) | Optional in dev (CAPTCHA no-ops); required in prod |
| `TURNSTILE_SECRET` | Cloudflare Turnstile server-side secret used in `siteverify` | Optional in dev; required in prod |
| `COOKIE_SECRET` | Used by `@fastify/cookie` for signed cookies. Generate `openssl rand -hex 32` | Required everywhere |
| `VITE_TURNSTILE_SITE_KEY` | Same as `TURNSTILE_SITE_KEY`, exposed to the web bundle | Same as above |

`CORS_ORIGINS` and `app.enableCors({ credentials: true })` are already configured — cookies will flow.

## Technical design — frontend (Phase 12)

- Port `OnboardingCard` from the design bundle into `src/components/auth/`. Split into one file per screen for editor sanity: `EmailScreen.tsx`, `OtpScreen.tsx`, `PasswordSetupScreen.tsx`, `PasswordEntryScreen.tsx`, `SuccessScreen.tsx`, plus an `OnboardingCard.tsx` dispatcher and an `useOnboarding.ts` hook that owns the state machine.
- Use the design's CSS (`onboarding.css` + `onboarding-page.css`) as the starting point; convert relevant tokens to Tailwind utilities where it doesn't fight the design — but accept that this card has a custom look and a small island of plain CSS is fine (mirror `DialogProvider.tsx`'s pattern of co-located CSS where used).
- Turnstile integration: small singleton script loader in `src/utils/turnstile.ts` mirroring `src/utils/google.ts`. Invisible widget — mint a token on every Continue / Resend / Verify submit. Re-mint after expiry.
- Password strength meter must match backend's `is-strong-password.validator.ts` exactly. Co-locate the JS regex constants in `src/utils/password-policy.ts` and have a backend↔frontend reconciliation test in CI later (out of scope for this phase, note in TODO).
- i18n keys live under `auth.onboarding.*`. Add to both `en.json` and `zh-TW.json`.
- Routes: `/login` continues to serve as the unified onboarding URL. No new routes needed — the state machine lives inside the page.

## Open questions / deferred

1. **Password special-char set parity.** Backend validator (`is-strong-password.validator.ts`) currently allows a wider set than the design (`|,.<>/?~`` extra). Decision: keep backend wider (don't regress existing accounts that may have those chars); web meter informs with the broader-allow regex from a shared `password-policy.ts`. To be confirmed before Phase 12 builds the meter.
2. **Trusted device settings UI.** Listing + revoking sessions/devices is out of scope here. File a TODO once Phase 11 lands.
3. **Backend↔frontend password rule reconciliation test.** Defer to a follow-up; not blocking.
4. **Old `POST /users/signup` deletion timing.** Will land in Phase 8. Pre-Phase-8 frontend pointer bumps continue to work because the frontend rewrite is Phase 12.
5. **Rate-limit envelope for `/auth/email-status`.** Will lean on `@nestjs/throttler` per IP at e.g. `30/min`, `120/15min` — re-evaluate after Phase 5 with real traffic.

## Resume checklist

When resuming cold, read in this order:

1. This file — the Decisions taken section is canonical.
2. `r_trading_journal_backend/src/auth/auth.controller.ts` + `auth.service.ts` — current state of auth surface.
3. `r_trading_journal_backend/prisma/schema.prisma` — has Phase 1+3+9 schema landed?
4. `r_trading_journal_web/src/components/LoginPage.tsx` — has Phase 12 replaced it?

The phase table is the ground truth for what's done. Update it in the same commit as the code change.
