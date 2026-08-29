import { describe, expect, it } from 'vitest';
import { mobileHeadingFor } from './mobilePageHeading';

describe('mobileHeadingFor', () => {
  it('gives a heading to routes that have none of their own', () => {
    expect(mobileHeadingFor('/positions')?.labelKey).toBe('nav.positions');
    expect(mobileHeadingFor('/cashflows')?.labelKey).toBe('nav.cashflows');
    expect(mobileHeadingFor('/fx-conversions')?.labelKey).toBe(
      'nav.fxConversions',
    );
    expect(mobileHeadingFor('/import')?.labelKey).toBe('nav.importData');
  });

  it('gives none to the dashboard, which shows no page title at any width', () => {
    expect(mobileHeadingFor('/')).toBeNull();
  });

  it('gives none to routes that lead with their own heading', () => {
    expect(mobileHeadingFor('/settings')).toBeNull();
    expect(mobileHeadingFor('/transactions')).toBeNull();
  });

  it('resolves a sub-path to its section', () => {
    // Settings' panels are sub-routes; they inherit Settings' own heading.
    expect(mobileHeadingFor('/settings/password')).toBeNull();
    // A detail route under a headed section keeps that section's heading.
    expect(mobileHeadingFor('/positions/abc')?.labelKey).toBe('nav.positions');
  });

  it('matches on a whole segment, not a string prefix', () => {
    // The distinguishing case: a plain `startsWith('/positions')` would hand
    // this unrelated route the Positions heading. Segment matching makes it
    // its own (unknown) route instead.
    expect(mobileHeadingFor('/positions-archive')).toBeNull();
    expect(mobileHeadingFor('/settings-export')).toBeNull();
  });

  it('ignores a trailing slash', () => {
    expect(mobileHeadingFor('/positions/')?.labelKey).toBe('nav.positions');
    expect(mobileHeadingFor('/')).toBeNull();
  });

  it('gives no heading to an unknown route', () => {
    expect(mobileHeadingFor('/nope')).toBeNull();
  });
});
