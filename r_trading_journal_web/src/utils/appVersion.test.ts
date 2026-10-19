import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import {
  buildAppVersion,
  copyrightYears,
  FIRST_PUBLISHED_YEAR,
  getAppVersion,
  parseBuildStamp,
} from './appVersion';

describe('buildAppVersion', () => {
  it('builds the version from the series and the build stamp', () => {
    const version = buildAppVersion(pkg.version, '202608301412');

    // Compared against package.json rather than a literal: the series is
    // injected from there by a Vite `define`, and that single-source-of-truth
    // plumbing is the thing worth protecting. A hardcoded series would pass a
    // shape assertion but fail this one.
    const series = pkg.version.split('.').slice(0, 2).join('.');
    expect(version.label).toBe(`v${series}.202608301412`);
    expect(version.buildYear).toBe(2026);
  });

  it('shows the version alone, with no commit and no suffix', () => {
    // The footer prints exactly this. Anything appended here is something the
    // reader has to parse past to read the version.
    expect(buildAppVersion('0.1.0', '202608301412').label).toBe(
      'v0.1.202608301412',
    );
  });
});

describe('parseBuildStamp', () => {
  // Every invalid input THROWS. There is no dev label and no fallback: a
  // version that is not this build's is worse than a failure, because a bug
  // report filed against it points at the wrong commit.
  it.each([
    ['absent', undefined],
    ['empty', ''],
    ['too short', '2026083014'],
    ['not digits', '20260830141z'],
    ['impossible month', '202699301412'],
    ['impossible day', '202602301412'],
    ['impossible hour', '202608302512'],
    ['year zero', '000001010000'],
    ['a year before this app existed', '202408301412'],
    ['a far-future year (digit typo)', '212608301412'],
  ])('throws on a %s stamp', (_label, stamp) => {
    expect(() => parseBuildStamp(stamp)).toThrow();
  });

  it('names the offending value so a failed build is diagnosable', () => {
    expect(() => parseBuildStamp('nonsense')).toThrow(/nonsense/);
  });

  it('accepts a valid stamp', () => {
    expect(parseBuildStamp('202601020304')).toEqual({
      stamp: '202601020304',
      year: 2026,
    });
  });
});

describe('getAppVersion', () => {
  it('reads the build-time globals without throwing', () => {
    // Proves the whole chain: vite.config.ts resolved a real stamp (from CI or
    // the local git commit) and the app parses it back. If the build could
    // produce an unusable stamp, this is where it surfaces.
    expect(getAppVersion().label).toMatch(/^v\d+\.\d+\.\d{12}$/);
  });
});

describe('copyrightYears', () => {
  it('prints a single year while the build is from the start year', () => {
    expect(copyrightYears(2025, 2025)).toBe('2025');
  });

  it('prints an en-dashed range once a later build exists', () => {
    expect(copyrightYears(2025, 2026)).toBe('2025–2026');
  });

  it('never prints a backwards range', () => {
    expect(copyrightYears(2025, 2024)).toBe('2025');
  });
});

describe('FIRST_PUBLISHED_YEAR', () => {
  it("dates the work, not the web code's own history, and never the current year", () => {
    // 2025-11-24 is the first commit of the originating monorepo. The web
    // code's own first commit (2026-01-17) is just the migration out of
    // it, so dating the copyright from there would disclaim a year of work.
    // Also guards against someone "refreshing" this to the current year.
    expect(FIRST_PUBLISHED_YEAR).toBe(2025);
  });
});
