/**
 * Facts shared by both policies, kept in one place so the two documents can
 * never disagree with each other.
 */

/**
 * The published contact for privacy requests, account deletion, and security
 * reports. Interpolated into the policy text rather than written into the
 * locale bundles, so changing it is one edit rather than a dozen across two
 * languages.
 */
export const LEGAL_CONTACT_EMAIL = 'support@rtradingjournal.com';

/**
 * The date the policies last changed materially, as an ISO day.
 *
 * Bump this by hand whenever the wording of either policy changes in a way
 * that affects a reader — that is exactly what the date is claiming, so it
 * must not be derived from a build stamp or the current date, both of which
 * would move when nothing about the policy did.
 */
export const LEGAL_LAST_UPDATED = '2026-12-22';

/** Anchor ids — the footer and signup screen deep-link to these. */
export const PRIVACY_ANCHOR = 'privacy';
export const TERMS_ANCHOR = 'terms';

/** Where the policy text was adapted from; CC BY 4.0 requires the credit. */
export const ATTRIBUTION_URL = 'https://github.com/basecamp/policies';
