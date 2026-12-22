import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BrokerSyncError } from '../broker-sync.constants';
import { BrokerCredentialCipher } from './broker-credential.cipher';

const VALID_KEY_A =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const VALID_KEY_B =
  'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

function makeCipher(key: string | undefined): BrokerCredentialCipher {
  const config = {
    get: jest.fn().mockReturnValue(key),
  } as unknown as ConfigService;
  return new BrokerCredentialCipher(config);
}

describe('BrokerCredentialCipher', () => {
  it('treats missing or malformed keys as unconfigured and warns only for malformed values', () => {
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      for (const unsetKey of [undefined, '']) {
        const cipher = makeCipher(unsetKey);
        expect(cipher.isConfigured()).toBe(false);
        expect(() => cipher.encryptToken('secret')).toThrow(
          BrokerSyncError.BROKER_SYNC_NOT_CONFIGURED,
        );
      }
      expect(warnSpy).not.toHaveBeenCalled();

      for (const badKey of ['short', 'z'.repeat(64), 'a'.repeat(62)]) {
        const cipher = makeCipher(badKey);
        expect(cipher.isConfigured()).toBe(false);
        expect(() => cipher.decryptToken('v1:aa:bb:cc')).toThrow(
          BrokerSyncError.BROKER_SYNC_NOT_CONFIGURED,
        );
      }
      expect(warnSpy).toHaveBeenCalledTimes(3);
      for (const call of warnSpy.mock.calls as [string][]) {
        expect(call[0]).not.toContain('z'.repeat(64));
        expect(call[0]).not.toContain('a'.repeat(62));
      }
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('round-trips plaintext with v1:<iv>:<tag>:<ct> format, fresh IV, and optional AAD', () => {
    const cipher = makeCipher(VALID_KEY_A);
    expect(cipher.isConfigured()).toBe(true);

    const token = '123456789012345678901234';
    const first = cipher.encryptToken(`  ${token}  `);
    const second = cipher.encryptToken(token);

    expect(first).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(second).not.toBe(first);
    expect(first).not.toContain(token);
    expect(cipher.decryptToken(first)).toBe(token);
    expect(cipher.decryptToken(second)).toBe(token);

    const bound = cipher.encryptToken(token, 'pf-1:IBKR');
    expect(cipher.decryptToken(bound, 'pf-1:IBKR')).toBe(token);
    expect(() => cipher.decryptToken(bound, 'pf-2:IBKR')).toThrow();
    expect(() => cipher.decryptToken(bound)).toThrow();
  });

  it('rejects empty or whitespace-only plaintext', () => {
    const cipher = makeCipher(VALID_KEY_A);
    expect(() => cipher.encryptToken('')).toThrow();
    expect(() => cipher.encryptToken('   \n\t  ')).toThrow();
  });

  it('detects tampering on IV, auth tag, ciphertext, and wrong key', () => {
    const cipherA = makeCipher(VALID_KEY_A);
    const cipherB = makeCipher(VALID_KEY_B);
    const encoded = cipherA.encryptToken('flex-token-abcdef');
    const [version, ivHex, tagHex, ctHex] = encoded.split(':');
    const flipFirstHex = (hex: string) =>
      `${hex[0] === '0' ? '1' : '0'}${hex.slice(1)}`;

    expect(() =>
      cipherA.decryptToken(
        `${version}:${flipFirstHex(ivHex)}:${tagHex}:${ctHex}`,
      ),
    ).toThrow();
    expect(() =>
      cipherA.decryptToken(
        `${version}:${ivHex}:${flipFirstHex(tagHex)}:${ctHex}`,
      ),
    ).toThrow();
    expect(() =>
      cipherA.decryptToken(
        `${version}:${ivHex}:${tagHex}:${flipFirstHex(ctHex)}`,
      ),
    ).toThrow();
    expect(() => cipherB.decryptToken(encoded)).toThrow();
    expect(() =>
      cipherA.decryptToken(`v2:${ivHex}:${tagHex}:${ctHex}`),
    ).toThrow();
    expect(() => cipherA.decryptToken('malformed')).toThrow();
  });

  it('extracts last 4 trimmed characters', () => {
    const cipher = makeCipher(VALID_KEY_A);
    expect(cipher.extractLast4('  abcdef1234  ')).toBe('1234');
    expect(cipher.extractLast4('ab')).toBe('ab');
  });
});
