import { describe, it, expect } from 'vitest';
import {
  primaryAddActionForPath,
  secondaryAddActions,
} from './headerAddActions';

describe('primaryAddActionForPath — header CTA follows the current page', () => {
  it('maps the cashflows page to Add Cashflow', () => {
    expect(primaryAddActionForPath('/cashflows')).toBe('cashflow');
  });

  it('maps the fx-conversions page to Add FX Conversion', () => {
    expect(primaryAddActionForPath('/fx-conversions')).toBe('fx');
  });

  it.each([
    '/',
    '/positions',
    '/transactions',
    '/settings',
    '/settings/currency',
    '/developer-tools',
  ])('falls back to Add Position on %s', (pathname) => {
    expect(primaryAddActionForPath(pathname)).toBe('position');
  });

  // useLocation().pathname strips the query string, but the matching tolerates
  // sub-paths so a page family keeps its primary action across nested routes.
  it('matches sub-paths of a page family (prefix rule)', () => {
    expect(primaryAddActionForPath('/cashflows/anything')).toBe('cashflow');
    expect(primaryAddActionForPath('/fx-conversions/anything')).toBe('fx');
  });

  // /fx-conversions must not be swallowed by the /cashflows branch (no collision).
  it('does not confuse fx-conversions with cashflows', () => {
    expect(primaryAddActionForPath('/fx-conversions')).not.toBe('cashflow');
  });
});

describe('secondaryAddActions — Add Position pinned top, primary excluded', () => {
  it('excludes the primary and keeps the other two in canonical order', () => {
    expect(secondaryAddActions('position').map((a) => a.id)).toEqual([
      'cashflow',
      'fx',
    ]);
  });

  it('pins Add Position to the top when Add Cashflow is primary', () => {
    expect(secondaryAddActions('cashflow').map((a) => a.id)).toEqual([
      'position',
      'fx',
    ]);
  });

  it('pins Add Position to the top when Add FX Conversion is primary', () => {
    expect(secondaryAddActions('fx').map((a) => a.id)).toEqual([
      'position',
      'cashflow',
    ]);
  });

  it('never lists the primary action in the secondary menu', () => {
    for (const primary of ['position', 'cashflow', 'fx'] as const) {
      expect(secondaryAddActions(primary).map((a) => a.id)).not.toContain(
        primary,
      );
    }
  });

  it('carries through a navigable path and i18n label key for each entry', () => {
    for (const action of secondaryAddActions('cashflow')) {
      expect(action.path).toContain('?action=add');
      expect(action.labelKey).toMatch(/^actions\.add/);
    }
  });
});
