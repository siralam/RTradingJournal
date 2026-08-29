import { describe, expect, it } from 'vitest';
import { showsGenericMobileHeading } from './mobilePageHeading';

describe('showsGenericMobileHeading', () => {
  it('shows the generic heading on routes that have no heading of their own', () => {
    expect(showsGenericMobileHeading('/positions')).toBe(true);
    expect(showsGenericMobileHeading('/cashflows')).toBe(true);
    expect(showsGenericMobileHeading('/fx-conversions')).toBe(true);
    expect(showsGenericMobileHeading('/import')).toBe(true);
  });

  it('suppresses it on the dashboard, which shows no page title at any width', () => {
    expect(showsGenericMobileHeading('/')).toBe(false);
  });

  it('suppresses it on routes that lead with their own heading', () => {
    expect(showsGenericMobileHeading('/settings')).toBe(false);
    expect(showsGenericMobileHeading('/settings/password')).toBe(false);
    expect(showsGenericMobileHeading('/transactions')).toBe(false);
  });

  it('matches the dashboard exactly — a nested route is a different page', () => {
    // `/` is an exact match, not a prefix: every route starts with it.
    expect(showsGenericMobileHeading('/positions/abc')).toBe(true);
  });
});
