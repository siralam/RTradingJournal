import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  verify,
} from 'node:crypto';
import {
  FutuPrivateKeyError,
  buildFutuAuthHeaders,
  buildFutuSignaturePayload,
  derivePublicKeyPem,
  generateFutuEd25519KeyPair,
  signFutuRequest,
  validateFutuPrivateKeyPem,
} from './futu-auth.signer';

describe('futu-auth.signer', () => {
  it('generates valid Ed25519 keypair and derives matching public key', () => {
    const pair = generateFutuEd25519KeyPair();
    expect(pair.privateKeyPem).toContain('BEGIN PRIVATE KEY');
    expect(pair.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(derivePublicKeyPem(pair.privateKeyPem)).toBe(pair.publicKeyPem);
  });

  it('builds exact 5-line signature payload preserving trailing newline', () => {
    const emptyGet = buildFutuSignaturePayload({
      timestampMs: '1700000000000',
      method: 'get',
      path: '/api/v1.0/accounts/authorized_trd_accs',
    });
    expect(emptyGet).toBe(
      '1700000000000\nGET\n/api/v1.0/accounts/authorized_trd_accs\n\n',
    );

    const body = '{"exchange":"US","order_ids":["1"]}';
    const expectedHash = createHash('sha256')
      .update(body, 'utf8')
      .digest('hex');
    const postWithQuery = buildFutuSignaturePayload({
      timestampMs: '1700000000123',
      method: 'post',
      path: '/api/v1.0/accounts/123/orders/detail',
      queryString: '?foo=bar',
      body,
    });
    expect(postWithQuery).toBe(
      `1700000000123\nPOST\n/api/v1.0/accounts/123/orders/detail\nfoo=bar\n${expectedHash}`,
    );
  });

  it('signs and verifies Ed25519 headers without Bearer prefix', () => {
    const { privateKeyPem, publicKeyPem } = generateFutuEd25519KeyPair();
    const headers = buildFutuAuthHeaders({
      appKey: '  test-app-key  ',
      privateKeyPem,
      method: 'GET',
      path: '/api/v1.0/accounts/authorized_trd_accs',
      timestampMs: 1700000000000,
      nonce: 'fixed_nonce_123',
    });

    expect(headers['X-Api-Key']).toBe('test-app-key');
    expect(headers['X-Timestamp']).toBe('1700000000000');
    expect(headers['X-Nonce']).toBe('fixed_nonce_123');
    expect(headers.Authorization.startsWith('Bearer ')).toBe(false);

    const payload = buildFutuSignaturePayload({
      timestampMs: '1700000000000',
      method: 'GET',
      path: '/api/v1.0/accounts/authorized_trd_accs',
    });
    const ok = verify(
      null,
      Buffer.from(payload, 'utf8'),
      createPublicKey(publicKeyPem),
      Buffer.from(headers.Authorization, 'base64'),
    );
    expect(ok).toBe(true);
  });

  it('supports RSA-SHA256 signing and verification', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const validated = validateFutuPrivateKeyPem(privateKey);
    expect(validated.algorithm).toBe('rsa');

    const payload = '1700000000000\nGET\n/api/v1.0/test\n\n';
    const sigBase64 = signFutuRequest(payload, privateKey);
    const ok = verify(
      'sha256',
      Buffer.from(payload, 'utf8'),
      createPublicKey(publicKey),
      Buffer.from(sigBase64, 'base64'),
    );
    expect(ok).toBe(true);
  });

  it('rejects empty, malformed, encrypted, and unsupported keys without echoing input', () => {
    const fakeSecret = '-----BEGIN ENCRYPTED PRIVATE KEY-----\nSECRET_BODY';
    expect(() => validateFutuPrivateKeyPem('')).toThrow(FutuPrivateKeyError);
    expect(() => validateFutuPrivateKeyPem('not-a-pem')).toThrow(
      FutuPrivateKeyError,
    );
    try {
      validateFutuPrivateKeyPem(fakeSecret);
      throw new Error('Expected FutuPrivateKeyError');
    } catch (err) {
      expect(err).toBeInstanceOf(FutuPrivateKeyError);
      expect((err as Error).message).not.toContain('SECRET_BODY');
    }

    const ec = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    expect(() => validateFutuPrivateKeyPem(ec.privateKey)).toThrow(
      /Unsupported private key type/,
    );
  });
});
