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
