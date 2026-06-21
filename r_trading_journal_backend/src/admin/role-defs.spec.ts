import { validateEntitlements } from '../entitlements/entitlements.catalog';
import { ADMIN_ROLE_NAME, SEED_ROLES } from './role-defs';

describe('SEED_ROLES', () => {
  it('every seed role has entitlements valid against the catalog', () => {
    // This is the CI guard for finding #1: a fat-fingered seed key/value fails
    // here before it can silently persist at boot.
    for (const r of SEED_ROLES) {
      expect(() => validateEntitlements(r.entitlements)).not.toThrow();
    }
  });

  it('defines the admin role with access.admin = true', () => {
    const admin = SEED_ROLES.find((r) => r.name === ADMIN_ROLE_NAME);
    expect(admin).toBeDefined();
    expect(admin?.entitlements['access.admin']).toBe(true);
  });

  it('has unique role names', () => {
    const names = SEED_ROLES.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
