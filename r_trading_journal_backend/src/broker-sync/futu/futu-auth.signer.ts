import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';
import {
  FUTU_PRIVATE_KEY_MAX_LENGTH,
  FutuApiErrorCode,
} from '../broker-sync.constants';

export interface FutuKeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
}

export interface ValidatedFutuPrivateKey {
  keyObject: KeyObject;
  algorithm: 'ed25519' | 'rsa';
}

export interface FutuSignaturePayloadParams {
  timestampMs: string;
  method: string;
  path: string;
  queryString?: string;
  body?: string;
}

export interface FutuAuthHeaderParams {
  appKey: string;
  privateKeyPem: string;
  method: string;
  path: string;
  queryString?: string;
  body?: string;
  timestampMs?: string | number;
  nonce?: string;
}

export class FutuPrivateKeyError extends Error {
  public readonly code = FutuApiErrorCode.INVALID_PRIVATE_KEY;

  constructor(message: string) {
    super(message);
    this.name = 'FutuPrivateKeyError';
  }
}

export function generateFutuEd25519KeyPair(): FutuKeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { privateKeyPem: privateKey, publicKeyPem: publicKey };
}

export function validateFutuPrivateKeyPem(
  pem: string,
): ValidatedFutuPrivateKey {
  const trimmed = pem.trim();
  if (!trimmed) {
    throw new FutuPrivateKeyError('Private key PEM is required.');
  }
  if (trimmed.length > FUTU_PRIVATE_KEY_MAX_LENGTH) {
    throw new FutuPrivateKeyError(
      `Private key PEM exceeds maximum length of ${FUTU_PRIVATE_KEY_MAX_LENGTH} characters.`,
    );
  }
  if (/ENCRYPTED/i.test(trimmed)) {
    throw new FutuPrivateKeyError(
      'Encrypted private keys are not supported. Provide an unencrypted Ed25519 or RSA PEM key.',
    );
  }

  let keyObject: KeyObject;
  try {
    keyObject = createPrivateKey({ key: trimmed, format: 'pem' });
  } catch {
    throw new FutuPrivateKeyError(
      'Invalid private key PEM. Provide a valid Ed25519 or RSA private key.',
    );
  }

  const keyType = keyObject.asymmetricKeyType;
  if (keyType !== 'ed25519' && keyType !== 'rsa') {
    throw new FutuPrivateKeyError(
      `Unsupported private key type "${keyType ?? 'unknown'}". Use Ed25519 or RSA.`,
    );
  }
  return { keyObject, algorithm: keyType };
}

export function derivePublicKeyPem(privateKeyPem: string): string {
  const { keyObject } = validateFutuPrivateKeyPem(privateKeyPem);
  return createPublicKey(keyObject)
    .export({ type: 'spki', format: 'pem' })
    .toString();
}

export function buildFutuSignaturePayload(
  params: FutuSignaturePayloadParams,
): string {
  const method = params.method.trim().toUpperCase();
  const queryString = params.queryString
    ? params.queryString.replace(/^\?/, '')
    : '';
  const bodyPart =
    params.body && params.body.length > 0
      ? createHash('sha256').update(params.body, 'utf8').digest('hex')
      : '';
  // Preserve trailing newline even when bodyPart (and queryString) are empty.
  return [params.timestampMs, method, params.path, queryString, bodyPart].join(
    '\n',
  );
}

export function signFutuRequest(
  payload: string,
  privateKeyPem: string,
): string {
  const { keyObject, algorithm } = validateFutuPrivateKeyPem(privateKeyPem);
  const data = Buffer.from(payload, 'utf8');
  const signature =
    algorithm === 'ed25519'
      ? sign(null, data, keyObject)
      : sign('sha256', data, keyObject);
  return signature.toString('base64');
}

export function buildFutuAuthHeaders(
  params: FutuAuthHeaderParams,
): Record<string, string> {
  const timestampMs =
    params.timestampMs !== undefined
      ? String(params.timestampMs)
      : String(Date.now());
  const nonce = params.nonce ?? randomBytes(16).toString('base64url');
  const payload = buildFutuSignaturePayload({
    timestampMs,
    method: params.method,
    path: params.path,
    queryString: params.queryString,
    body: params.body,
  });
  const signature = signFutuRequest(payload, params.privateKeyPem);

  return {
    'X-Api-Key': params.appKey.trim(),
    'X-Timestamp': timestampMs,
    'X-Nonce': nonce,
    // Futu expects the raw Base64 signature with no "Bearer " prefix.
    Authorization: signature,
  };
}
