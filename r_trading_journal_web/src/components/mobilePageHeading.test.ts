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
    // Roadmap heads itself beside its page icon, like Support; a generic
    // heading above it would stack two titles.
    expect(mobileHeadingFor('/support')).toBeNull();
    expect(mobileHeadingFor('/roadmap')).toBeNull();
    expect(mobileHeadingFor('/export')).toBeNull();
    expect(mobileHeadingFor('/broker-sync')).toBeNull();
  });

  it('pins which routes get a generic heading and which do not', () => {
    // Both halves in one assertion, because the failure mode is silence: an
    // UNREGISTERED route returns null exactly like a deliberate opt-out, so a
    // new page can quietly lose a heading nobody decided to remove.
    //
    // Honest about its limits: this list is hand-maintained, so it cannot by
    // itself force a NEW route to appear here. What it does do is fail the
    // moment an existing route silently changes sides.
    const routes = [
      '/',
      '/positions',
      '/transactions',
      '/cashflows',
      '/fx-conversions',
      '/broker-sync',
      '/tools',
      '/import',
      '/export',
      '/roadmap',
      '/support',
      '/settings',
      '/developer-tools',
    ];
    expect(routes.filter((r) => mobileHeadingFor(r) !== null)).toEqual([
      '/positions',
      '/cashflows',
      '/fx-conversions',
      '/import',
      '/developer-tools',
    ]);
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
