/**
 * The build identity shown in the footer.
 *
 * The version is `v<series>.<stamp>` — e.g. `v0.1.202608301412` — where the
 * stamp is the UTC `YYYYMMDDHHmm` of the commit the bundle was built from.
 *
 * Commit time rather than build or deploy time, on purpose:
 *  - images are built once and promoted to production later without a rebuild
 *    (build-then-promote CI), so a deploy time is unknowable at build time and
 *    would give one image two different versions across two promotes;
 *  - a commit time is reproducible — rebuilding the same commit yields the same
 *    version, which is the build-determinism property ADR-17 protects.
 *
 * **There is no fallback and no dev label.** `vite.config.ts` resolves the
 * stamp before the app is built and FAILS the build if it cannot, so a bundle
 * that exists always carries a real one. The throws below are assertions on
 * that guarantee, not a degradation path: a version is either the truth about
 * this build, or it is a lie that sends a bug report to the wrong commit.
 *
 * Note the stamp names a different commit depending on who built it: CI stamps
 * the PARENT repo's release commit (the release identity — it moves for
 * backend-only changes too), while a local build stamps this submodule's HEAD,
 * which is the only commit it can see. Same source tree, two possible versions.
 */

/** UTC `YYYYMMDDHHmm`. */
const STAMP_SHAPE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/;

/**
 * Year the work was first created — the start of the copyright range, and the
 * floor for a plausible build stamp.
 *
 * This is a claim about the WORK, not about any one repository. The web code
 * lives in a submodule whose first commit is 2026-01-17, but that commit is
 * itself titled "First commit after migrated frontend repository from
 * monorepo": the project actually began in the originating monorepo (now the
 * backend repository) on 2025-11-24. Dating the copyright from the submodule
 * split would disclaim a year of the work, so the range starts in 2025.
 *
 * A historical fact — it never moves. The END of the range moves with each
 * release (see `copyrightYears`).
 */
export const FIRST_PUBLISHED_YEAR = 2025;

/**
 * Upper bound for a plausible build stamp. A fixed century window rather than
 * a comparison against the current clock: a wrong clock must never reject a
 * legitimate build.
 */
const LAST_PLAUSIBLE_YEAR = FIRST_PUBLISHED_YEAR + 100;

export interface AppVersion {
  /** The version string the footer prints, e.g. `v0.1.202608301412`. */
  label: string;
  /** Calendar year the build was cut, for the copyright range. */
  buildYear: number;
}

/**
 * Validates a build stamp and returns its parts.
 *
 * Shared by the build-time check in `vite.config.ts` and the runtime read, so
 * the two can never disagree about what a valid stamp is.
 *
 * @throws if the stamp is absent, malformed, not a real instant, or carries an
 * implausible year.
 */
export function parseBuildStamp(stamp: string | undefined): {
  stamp: string;
  year: number;
} {
  const match = STAMP_SHAPE.exec(stamp ?? '');
  if (match === null) {
    throw new Error(
      `Build stamp must be 12 digits of UTC YYYYMMDDHHmm; got ${JSON.stringify(stamp)}`,
    );
  }

  const [, year, month, day, hour, minute] = match;
  const instant = new Date(`${year}-${month}-${day}T${hour}:${minute}:00.000Z`);
  // Compare the parsed instant back against the input rather than only testing
  // for NaN: an out-of-range day is not rejected, it is ROLLED FORWARD
  // (2026-02-30 becomes 2026-03-02), which would report a build time that never
  // existed. Every component must survive the round trip.
  if (
    instant.getUTCFullYear() !== Number(year) ||
    instant.getUTCMonth() + 1 !== Number(month) ||
    instant.getUTCDate() !== Number(day) ||
    instant.getUTCHours() !== Number(hour) ||
    instant.getUTCMinutes() !== Number(minute)
  ) {
    throw new Error(`Build stamp "${stamp}" is not a real UTC instant`);
  }

  // A well-formed but implausible year is broken input, not a build — `0000`,
  // or a digit typo like `2126`, which would otherwise publish a confident
  // `2025–2126` copyright range.
  const parsedYear = Number(year);
  if (parsedYear < FIRST_PUBLISHED_YEAR || parsedYear > LAST_PLAUSIBLE_YEAR) {
    throw new Error(
      `Build stamp "${stamp}" has an implausible year (expected ${FIRST_PUBLISHED_YEAR}-${LAST_PLAUSIBLE_YEAR})`,
    );
  }

  return { stamp: `${year}${month}${day}${hour}${minute}`, year: parsedYear };
}

/**
 * "0.1.0" -> "0.1". The build stamp replaces the patch component, so only the
 * series comes from package.json — the one place the version is bumped.
 */
function versionSeries(packageVersion: string): string {
  return packageVersion.split('.').slice(0, 2).join('.');
}

/**
 * Composes the displayed version. Kept pure — both inputs are passed in — so
 * it can be tested without reaching for the build-time globals.
 *
 * @throws via `parseBuildStamp` when the stamp is not a valid build identity.
 */
export function buildAppVersion(
  packageVersion: string,
  stamp: string | undefined,
): AppVersion {
  const built = parseBuildStamp(stamp);
  return {
    label: `v${versionSeries(packageVersion)}.${built.stamp}`,
    buildYear: built.year,
  };
}

/** The running bundle's version, from the values baked in at build time. */
export function getAppVersion(): AppVersion {
  return buildAppVersion(__APP_PACKAGE_VERSION__, __APP_BUILD_STAMP__);
}

/**
 * The year the site's copyright range ends. Sourced from the build, never from
 * the viewer's clock: a clock-derived year would assert the site was updated in
 * a year in which nothing was actually released, and would change what the page
 * says on 1 January without a release.
 */
export function copyrightYears(startYear: number, buildYear: number): string {
  if (buildYear <= startYear) return String(startYear);
  // En dash — the typographically correct separator for a range.
  return `${startYear}–${buildYear}`;
}
