# Settings Page Revamp — Progress Tracker

Source of truth for the multi-session settings-page revamp. Update this file in every commit that advances the rollout.

## Source design

`/tmp/design/rportfolio/project/Settings.html` + `settings.jsx` + `styles.css` (extracted from the design bundle at `https://api.anthropic.com/v1/design/h/wPlMINefO2uje5qVkfRXEQ?open_file=Settings.html`).

Read `settings.jsx` first when resuming — it is the canonical spec for section layout, panel structure, deep-link behaviour, and mobile section-picker UX.

## Decisions taken (DO NOT re-litigate without owner)

1. **One-page, sectioned shell.** Side-nav on the left, panel on the right. Groups: **Account** (Profile, Password, Connected accounts), **Trading** (Base currency, R unit, Performance), **App** (Language). Matches `SECTIONS` in `settings.jsx`.
2. **Deep-link via nested React Router subroutes**, not `location.hash`. Routes: `/settings`, `/settings/profile`, `/settings/password`, `/settings/connections`, `/settings/currency`, `/settings/r-unit`, `/settings/performance`, `/settings/language`. `/settings` redirects to `/settings/profile`. Reason: back-button, bookmarking, and deep-linking from `MemberMenu` are all native to React Router; hash adds nothing here.
3. **Per-panel save bar, not a single global Save.** Each panel manages its own dirty state and emits its own `PATCH` on save. Reason: panels target different endpoints (`/user-settings`, `/auth/change-password`, `/auth/google/link`); a single global Save is a leaky abstraction.
4. **Unsaved-changes guard required.** When a panel is dirty, the shell must block both in-app navigation (React Router `useBlocker`) and `beforeunload` and surface a confirm via `DialogProvider`. This is non-negotiable per owner instruction.
5. **Languages list stays at currently-supported set** (`en`, `zh-TW`) plus "System default". Do not add the design's extra languages until i18n bundles exist.
6. **Connections panel keeps the "More providers — Coming soon" placeholder row** so the empty state is informative.
7. **Profile-picture upload is OUT OF SCOPE.** Avatar in Profile panel renders a static initial-based circle. No upload/remove buttons.
8. **Phases 1 and 2 of the original proposal are merged.** Shipping the new shell with stub panels would temporarily break the working currency / R-unit / performance / language settings. Phase 1 cuts over all four together. New panels (profile/password/connections) are stubbed until their phase.
9. **Google web sign-in lands in Phase 3, not in a separate phase.** Originally TODO'd; expanded into Phase 3 when the Password panel's no-password branch made the dependency explicit. Layers shipped: `src/utils/google.ts` (singleton GIS script loader), `src/components/GoogleSignInButton.tsx` (reusable button), `src/auth-context.tsx` (extracted to break a circular import; adds `rotateToken` so token storage stays consistent across localStorage + api module + React state), `googleSignIn` / `googleLink` / `googleUnlink` API + hooks. `VITE_GOOGLE_CLIENT_ID` documented in `CLAUDE.md`.

## Phase plan

| Phase | Scope | Status |
|-------|-------|--------|
| 1 | Shell + side-nav + mobile section-picker + unsaved-guard + ported Currency/R-unit/Performance/Language panels + per-panel SaveBar pattern. New panels (Profile/Password/Connections) rendered as "Coming soon" stubs that link to their target phase. Old `SettingsPage.tsx` deleted. | DONE (awaiting review) |
| 2 | Profile panel — `displayName` (PATCH `/user-settings`), email read-only. | DONE |
| 3 | Password panel — change password (handles both has-password and Google-only initial-set with fresh GIS ID token), sign-out-other-sessions card. Reads `hasPassword` from `GET /auth/profile`. Also lands the first real Google web sign-in (LoginPage + reusable `GoogleSignInButton` + `auth-context.tsx` + `rotateToken` lifecycle). | DONE (awaiting review) |
| 4 | Connections panel — Google link/unlink, "More providers — Coming soon" placeholder, refuses-to-strand-user logic. Reads `linkedProviders` from `GET /auth/profile`. | DONE (awaiting review) |
| 5 | `MemberMenu` rewiring — final shortcut set lands on Change password / Base currency / Language / Other settings (+ dev-only Developer tools). Profile / appSettings dropped. Popover header upgraded with displayName + email sourced from cached `useUserSettings` / `useAuthProfile`. `DrawerItem.disabled` + `.badge` props and `header.soon`/`header.profile`/`header.appSettings` i18n keys cleaned up. | DONE |

Each phase = one review cycle, one commit per submodule + parent pointer bump, then move to the next.

## File map (kept up to date as we go)

```
r_trading_journal_web/src/
├── components/settings/
│   ├── SettingsPage.tsx         # Shell: layout + active-section dispatch
│   ├── SettingsSideNav.tsx      # Desktop side nav (grouped)
│   ├── SettingsMobilePicker.tsx # Mobile section picker (sheet)
│   ├── SettingsSaveBar.tsx      # Per-panel save bar (Discard + Save)
│   ├── PanelHead.tsx            # Panel title + subtitle
│   ├── PanelLayout.tsx          # PanelHead + content + SaveBar + unsaved-guard
│   ├── Field.tsx                # Reusable label/hint/input row
│   ├── sections.ts              # Section registry (id, group, label, icon, path)
│   ├── useUnsavedGuard.ts       # React Router + beforeunload guard
│   └── panels/
│       ├── StubPanel.tsx        # Placeholder used by P2-P4 panels until they ship
│       ├── CurrencyPanel.tsx
│       ├── RUnitPanel.tsx
│       ├── PerformancePanel.tsx
│       ├── LanguagePanel.tsx
│       ├── ProfilePanel.tsx     # Stub in P1, full in P2
│       ├── PasswordPanel.tsx    # Stub in P1, full in P3
│       └── ConnectionsPanel.tsx # Stub in P1, full in P4
└── App.tsx                       # Nested /settings/* routes
```

## Open questions / deferred

- Profile-picture upload deferred indefinitely. If/when added, will need a new backend endpoint and storage decision (out of scope of this revamp).
- Adding more languages requires populating i18n bundles first — not part of this revamp.
