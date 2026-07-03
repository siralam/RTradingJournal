/**
 * Base roles seeded create-if-missing on boot (DECISIONS.md ADR-44). Seeding
 * never OVERWRITES an existing role, so an admin's runtime edits to a role's
 * entitlements survive a redeploy. `beta` / `paid` are seeded but carry no
 * entitlements yet (no-op — they fall through to the default floor).
 *
 * Entitlement VALUES here must satisfy the code catalog (decimal entitlements
 * are decimal strings — convention-9). They go through the SAME
 * `validateEntitlements` gate as an admin write (at boot, in
 * `ensureBaseRolesSeeded`) and are asserted valid at CI (role-defs.spec.ts), so
 * a fat-fingered key here fails loudly rather than silently persisting.
 */
export const ADMIN_ROLE_NAME = 'admin';

/**
 * The trial role: a `$1`/mo AI cap auto-granted to every NEW user on signup, for
 * `TRIAL_DURATION_DAYS` (ADR-44 trial addendum). It deliberately carries NO
 * `UserRole.expiresAt` — the resolver would drop it the instant `expiresAt`
 * passes, re-introducing a capped gap before the usage reset. Instead
 * `TrialExpiryService` (the SOLE actor) computes the end from `UserRole.createdAt`
 * and, at/after it, atomically removes the role AND zeros the user's current-month
 * usage so they step straight from `$1` to a fresh `$0.20` with no capped window.
 */
export const TRIAL_ROLE_NAME = 'trial';
export const TRIAL_DURATION_DAYS = 14;
/**
 * The trial window as a millisecond span — the single source both the expiry
 * sweep (cutoff = now − span) and the admin detail view (end = grant + span)
 * derive from, so the two inverse computations can never drift.
 */
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;

export interface SeedRole {
  name: string;
  label: string;
  entitlements: Record<string, string | boolean>;
}

export const SEED_ROLES: readonly SeedRole[] = [
  {
    name: ADMIN_ROLE_NAME,
    label: 'Administrator',
    entitlements: {
      'ai.monthlyUsdCap': '100',
      'access.admin': true,
      'features.premium': true,
    },
  },
  {
    name: 'vip',
    label: 'VIP',
    entitlements: {
      'ai.monthlyUsdCap': '5',
      'features.premium': true,
    },
  },
  {
    name: TRIAL_ROLE_NAME,
    label: 'Trial',
    entitlements: {
      'ai.monthlyUsdCap': '1',
    },
  },
  {
    name: 'beta',
    label: 'Beta',
    entitlements: {},
  },
  {
    name: 'paid',
    label: 'Paid',
    entitlements: {},
  },
];
