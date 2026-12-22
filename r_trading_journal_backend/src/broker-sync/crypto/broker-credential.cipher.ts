import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { BrokerSyncError } from '../broker-sync.constants';

const KEY_ENV_NAME = 'BROKER_CREDENTIAL_ENCRYPTION_KEY';
const CIPHERTEXT_VERSION = 'v1';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEX_KEY_PATTERN = /^[0-9a-fA-F]{64}$/;
const HEX_PATTERN = /^[0-9a-fA-F]+$/;

/** Missing or bad key leaves `isConfigured()` false instead of failing startup, so only broker routes return 503. */
@Injectable()
export class BrokerCredentialCipher {
  private readonly logger = new Logger(BrokerCredentialCipher.name);
  private readonly key: Buffer | null;

  constructor(config: ConfigService) {
    const raw = config.get<string>(KEY_ENV_NAME)?.trim();
    if (!raw) {
      this.key = null;
      return;
    }
    if (!HEX_KEY_PATTERN.test(raw)) {
      this.logger.warn(
        `${KEY_ENV_NAME} is set but malformed (expected 64 hex chars); broker sync disabled`,
      );
      this.key = null;
      return;
    }
    this.key = Buffer.from(raw, 'hex');
  }

  isConfigured(): boolean {
    return this.key !== null;
  }

  extractLast4(token: string): string {
    return token.trim().slice(-4);
  }

  encryptToken(plaintext: string, aad?: string): string {
    const key = this.requireKey();
    const trimmed = plaintext.trim();
    if (!trimmed) {
      throw new Error('Broker token must not be empty');
    }
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    cipher.setAAD(buildAadBuffer(aad));
    const encrypted = Buffer.concat([
      cipher.update(trimmed, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${CIPHERTEXT_VERSION}:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decryptToken(encoded: string, aad?: string): string {
    const key = this.requireKey();
    const parts = encoded.split(':');
    if (parts.length !== 4 || parts[0] !== CIPHERTEXT_VERSION) {
      throw new Error('Invalid encrypted broker credential format');
    }
    const [, ivHex, tagHex, ctHex] = parts;
    if (
      ivHex.length !== IV_BYTES * 2 ||
      !HEX_PATTERN.test(ivHex) ||
      tagHex.length !== AUTH_TAG_BYTES * 2 ||
      !HEX_PATTERN.test(tagHex) ||
      ctHex.length === 0 ||
      ctHex.length % 2 !== 0 ||
      !HEX_PATTERN.test(ctHex)
    ) {
      throw new Error('Invalid encrypted broker credential payload');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivHex, 'hex'),
      { authTagLength: AUTH_TAG_BYTES },
    );
    decipher.setAAD(buildAadBuffer(aad));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(ctHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  private requireKey(): Buffer {
    if (!this.key) {
      throw new Error(BrokerSyncError.BROKER_SYNC_NOT_CONFIGURED);
    }
    return this.key;
  }
}

function buildAadBuffer(aad?: string): Buffer {
  return Buffer.from(
    aad ? `${CIPHERTEXT_VERSION}:${aad}` : CIPHERTEXT_VERSION,
    'utf8',
  );
}
