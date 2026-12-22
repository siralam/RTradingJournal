import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Prefix distinguishing personal API tokens from session JWTs (which are
 * three dot-separated base64url segments). Also aids secret scanners.
 */
export const API_TOKEN_PREFIX = 'rtj_';

/** 32 bytes of CSPRNG → 64 lowercase hex characters (256 bits of entropy). */
const SECRET_BYTES = 32;

/** Number of leading chars stored for human display / CLI revocation (`rtj_` + 8 hex). */
export const API_TOKEN_DISPLAY_PREFIX_LEN = 12;

const API_TOKEN_REGEX = /^rtj_[0-9a-f]{64}$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

export interface GeneratedApiToken {
  plaintextToken: string;
  tokenPrefix: string;
  tokenHash: string;
}

/**
 * True when a Bearer value looks like an API token attempt (`rtj_...`) rather
 * than a JWT, so the guard routes it to API-token validation (and fails fast
 * on malformed `rtj_` tokens without passing them to Passport JWT).
 */
export function isApiTokenCandidate(bearer: string): boolean {
  return bearer.startsWith(API_TOKEN_PREFIX);
}

/** Strict wire format check executed before any database lookup. */
export function isValidApiTokenFormat(raw: string): boolean {
  return API_TOKEN_REGEX.test(raw);
}

/** SHA-256 hex digest of a raw token. */
export function hashApiToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/** Generates a fresh CSPRNG API token together with its prefix and SHA-256 hash. */
export function generateApiToken(): GeneratedApiToken {
  const secretHex = randomBytes(SECRET_BYTES).toString('hex');
  const plaintextToken = `${API_TOKEN_PREFIX}${secretHex}`;
  return {
    plaintextToken,
    tokenPrefix: plaintextToken.slice(0, API_TOKEN_DISPLAY_PREFIX_LEN),
    tokenHash: hashApiToken(plaintextToken),
  };
}

/** Constant-time verification of a raw token against a stored SHA-256 hex hash. */
export function verifyApiTokenHash(raw: string, storedHash: string): boolean {
  if (!SHA256_HEX_REGEX.test(storedHash)) {
    return false;
  }
  const computed = Buffer.from(hashApiToken(raw), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (computed.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(computed, expected);
}
