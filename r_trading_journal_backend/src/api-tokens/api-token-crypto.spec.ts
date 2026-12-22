import {
  API_TOKEN_DISPLAY_PREFIX_LEN,
  API_TOKEN_PREFIX,
  generateApiToken,
  hashApiToken,
  isApiTokenCandidate,
  isValidApiTokenFormat,
  verifyApiTokenHash,
} from './api-token-crypto';
import {
  API_TOKEN_SCOPES,
  isApiTokenScope,
  normalizeAndValidateScopes,
} from './api-token-scopes';
import { BadRequestException } from '@nestjs/common';

describe('api-token-crypto', () => {
  it('generates a 68-char rtj_<64 hex> token with 12-char display prefix and SHA-256 hash', () => {
    const first = generateApiToken();
    const second = generateApiToken();

    expect(first.plaintextToken).not.toBe(second.plaintextToken);
    expect(first.plaintextToken.startsWith(API_TOKEN_PREFIX)).toBe(true);
    expect(first.plaintextToken).toHaveLength(API_TOKEN_PREFIX.length + 64);
    expect(first.tokenPrefix).toBe(
      first.plaintextToken.slice(0, API_TOKEN_DISPLAY_PREFIX_LEN),
    );
    expect(first.tokenHash).toBe(hashApiToken(first.plaintextToken));
    expect(isValidApiTokenFormat(first.plaintextToken)).toBe(true);
    expect(verifyApiTokenHash(first.plaintextToken, first.tokenHash)).toBe(
      true,
    );
  });

  it('distinguishes API token candidates from JWTs and rejects malformed tokens', () => {
    expect(isApiTokenCandidate('rtj_anything')).toBe(true);
    expect(isApiTokenCandidate('eyJhbGciOiJIUzI1NiJ9.payload.sig')).toBe(false);

    expect(isValidApiTokenFormat('rtj_short')).toBe(false);
    expect(isValidApiTokenFormat(`rtj_${'A'.repeat(64)}`)).toBe(false);
    expect(isValidApiTokenFormat(`rtj_${'g'.repeat(64)}`)).toBe(false);
    expect(isValidApiTokenFormat(`rtj_${'a'.repeat(63)}`)).toBe(false);
    expect(isValidApiTokenFormat(`rtj_${'a'.repeat(65)}`)).toBe(false);
    expect(isValidApiTokenFormat(`rtj_${'0'.repeat(64)}`)).toBe(true);
  });

  it('rejects wrong token or malformed stored hash in verifyApiTokenHash', () => {
    const generated = generateApiToken();
    const other = generateApiToken();
    expect(verifyApiTokenHash(other.plaintextToken, generated.tokenHash)).toBe(
      false,
    );
    expect(verifyApiTokenHash(generated.plaintextToken, 'not-a-hash')).toBe(
      false,
    );
  });
});

describe('api-token-scopes', () => {
  it('validates, trims, deduplicates and preserves canonical scope order', () => {
    const result = normalizeAndValidateScopes([
      'journal:write',
      ' portfolio:read ',
      'journal:write',
    ]);
    expect(result).toEqual(['portfolio:read', 'journal:write']);
    expect(isApiTokenScope('export:read')).toBe(true);
    expect(isApiTokenScope('admin:write')).toBe(false);
  });

  it('rejects empty or unknown scope lists', () => {
    expect(() => normalizeAndValidateScopes([])).toThrow(BadRequestException);
    expect(() =>
      normalizeAndValidateScopes(['portfolio:read', 'admin:all']),
    ).toThrow(BadRequestException);
    expect(API_TOKEN_SCOPES).toEqual([
      'portfolio:read',
      'export:read',
      'market:read',
      'journal:write',
      'broker:sync',
    ]);
  });
});
