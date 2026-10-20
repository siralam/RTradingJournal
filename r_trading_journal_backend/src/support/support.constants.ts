/**
 * Limits and error codes for the Help & Feedback intake.
 *
 * The length caps are counted in **Unicode code points**, and all three layers
 * must agree on that:
 *   - `class-validator`'s @MaxLength delegates to validator.js `isLength`,
 *     which discounts surrogate pairs — so it counts code points, NOT UTF-16
 *     code units (verified in create-support-request.dto.spec.ts);
 *   - Postgres `varchar(n)` counts code points;
 *   - the browser counter must therefore use `[...value].length`, never the
 *     naive `value.length`, which counts UTF-16 code units and would show 240
 *     for 120 emoji the server happily accepts.
 * Do not switch any layer to grapheme counting (`Intl.Segmenter`) either: a
 * ZWJ family emoji is one grapheme but five code points, so the counter would
 * then let the user submit text the server rejects.
 */
export const SUPPORT_TITLE_MAX = 120;
export const SUPPORT_CONTENT_MAX = 4000;

/**
 * Diagnostic context. Both are client-supplied / attacker-controlled, so they
 * are capped, stored as opaque text, and never parsed.
 */
export const SUPPORT_APP_VERSION_MAX = 64;
export const SUPPORT_USER_AGENT_MAX = 512;

/**
 * Per-request multipart limits for `POST /support/requests`. These are passed
 * to `req.parts()` so they are enforced by the transport BEFORE anything is
 * buffered — the global registration in main.ts allows a 10 MiB file (the CSV
 * import's budget), and this endpoint must not inherit it.
 *
 * `fields: 6` covers the five text fields with one spare; `fieldSize` bounds a
 * single text field, which matters because `content` is a free-text area a
 * user can paste megabytes into.
 */
export const SUPPORT_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MiB
export const SUPPORT_MAX_FIELDS = 6;
/**
 * Per-field byte ceiling. Note this is a busboy TRUNCATION limit, not an
 * error: a larger field arrives silently clipped, and is then rejected by the
 * DTO's @MaxLength. That is safe only because the clip point is far above the
 * character caps — 4000 code points cannot exceed 16 KiB of UTF-8 — so a
 * legitimate value is never truncated, and a truncated one always fails
 * validation anyway. Keep this comfortably above SUPPORT_CONTENT_MAX * 4.
 */
export const SUPPORT_MAX_FIELD_BYTES = 64 * 1024; // 64 KiB

/**
 * Whole-request ceiling, checked against Content-Length before any parsing.
 *
 * This is NOT redundant with SUPPORT_MAX_ATTACHMENT_BYTES. @fastify/multipart
 * does not abort the request when a file exceeds `fileSize`: it records the
 * error and surfaces it only once busboy reaches the end of the stream, so the
 * entire body is read off the socket first. Rejecting up front on the declared
 * length keeps an honest client's oversized upload from being streamed in
 * full. A client that lies about (or omits) Content-Length still gets read,
 * bounded only by the rate limit — an accepted residual.
 *
 * A second accepted residual: an oversized request is a 413 and the user's text
 * goes with it, unlike a failed STORE (where the text is kept). Keeping the text
 * would mean reading the whole body first, which this check exists to avoid.
 * The web client checks the size before sending.
 */
export const SUPPORT_MAX_REQUEST_BYTES =
  SUPPORT_MAX_ATTACHMENT_BYTES + 256 * 1024;

/**
 * Per-user submission budget. Enforced by UserThrottlerGuard against the
 * registered `sustained` window (see common/throttler.config.ts).
 */
export const SUPPORT_RATE_LIMIT = 5;
export const SUPPORT_RATE_WINDOW_SECONDS = 60 * 60;

/**
 * Machine-readable error codes on the intake path. The web client switches on
 * these to pick its message, so they are part of the API contract — see
 * `API_CONTRACTS.md`.
 */
export const SupportError = {
  /** The request was not multipart/form-data at all. */
  EXPECTED_MULTIPART: 'EXPECTED_MULTIPART',
  /**
   * The request as a whole, or the screenshot within it, is over the limit.
   * One code covers both because the client's remedy is identical: attach a
   * smaller image.
   */
  UPLOAD_TOO_LARGE: 'UPLOAD_TOO_LARGE',
  /** More parts or fields than the endpoint accepts. */
  TOO_MANY_PARTS: 'TOO_MANY_PARTS',
  /**
   * The multipart body could not be parsed — malformed, an illegal field
   * name, a field declaring a Content-Type whose body does not match it.
   * A well-behaved client cannot produce this.
   */
  MALFORMED_MULTIPART: 'MALFORMED_MULTIPART',
  /**
   * The upload's magic bytes are not a PNG, JPEG or WebP. Judged by content,
   * never by file name or declared Content-Type.
   */
  UNSUPPORTED_IMAGE_TYPE: 'UNSUPPORTED_IMAGE_TYPE',
  /**
   * A field failed DTO validation (too long, blank, unknown enum value,
   * unexpected extra field). Carries a `fields` array naming the offenders.
   *
   * This exists so the endpoint has ONE error vocabulary: without it the
   * commonest failures would come back in Nest's stock validation shape with
   * no `errorCode` at all, and a client written to switch on `errorCode`
   * would fall through to a generic message for every ordinary mistake.
   */
  INVALID_FIELDS: 'INVALID_FIELDS',
} as const;

export type SupportErrorCode = (typeof SupportError)[keyof typeof SupportError];
