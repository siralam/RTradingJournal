import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Cloudflare Turnstile `siteverify` endpoint. Documented contract:
 *   POST https://challenges.cloudflare.com/turnstile/v0/siteverify
 *   Body (form-encoded or JSON): { secret, response, remoteip? }
 *   Response: { success: boolean, "error-codes"?: string[], ... }
 */
const TURNSTILE_VERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

// 5-second deadline on the round-trip. Phase 5's /auth/email-status is on
// the user-visible hot path; we'd rather fail open (return ok=false → OTP
// path) than block the response.
const VERIFY_TIMEOUT_MS = 5000;

interface TurnstileResponse {
  success: boolean;
  'error-codes'?: string[];
  challenge_ts?: string;
  hostname?: string;
}

export interface CaptchaVerifyResult {
  ok: boolean;
}

/**
 * Server-side verifier for Cloudflare Turnstile tokens. The frontend mints
 * tokens via the invisible widget and submits them on every endpoint that
 * accepts an email (email-status, otp/verify, otp/resend). This service
 * exchanges the token for a pass/fail decision at the Turnstile API.
 *
 * Dev parity: when `TURNSTILE_SECRET` is unset the verifier returns
 * `{ ok: true }` immediately. Mirrors how `RESEND_API_KEY` unset disables
 * mail sending in dev — keeps the onboarding flow runnable locally without
 * a Cloudflare account.
 */
@Injectable()
export class CaptchaService {
  private readonly logger = new Logger(CaptchaService.name);
  private readonly secret: string;

  constructor(config: ConfigService) {
    this.secret = config.get<string>('TURNSTILE_SECRET') ?? '';
  }

  /**
   * Returns `{ ok: true }` on a verified token and `{ ok: false }` on every
   * failure mode (Turnstile rejection, network error, non-2xx, malformed
   * response, timeout). Never throws — callers branch on `ok`.
   *
   * `remoteIp` is forwarded to Turnstile when known; Cloudflare uses it for
   * additional bot signal. Optional because the controller layer might not
   * always have a parsed remote IP (proxied requests etc.).
   */
  async verify(
    token: string | undefined | null,
    remoteIp?: string,
  ): Promise<CaptchaVerifyResult> {
    if (!this.secret) {
      // Dev / local: secret unset → accept any token (including missing or
      // empty). Mirrors how unset RESEND_API_KEY disables mail send. Note
      // the asymmetry vs prod: prod rejects an empty/missing token with
      // ok:false, so a controller that forgets to forward the token will
      // pass dev tests and fail closed in prod the moment TURNSTILE_SECRET
      // is configured. Integration tests and any deployed environment
      // should run with the secret set to catch that early.
      return { ok: true };
    }
    if (!token) return { ok: false };

    const body = new URLSearchParams({
      secret: this.secret,
      response: token,
    });
    if (remoteIp) body.set('remoteip', remoteIp);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
    try {
      const res = await fetch(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        body,
        signal: controller.signal,
      });
      if (!res.ok) {
        this.logger.warn(
          `Turnstile siteverify HTTP ${res.status} — treating as failure`,
        );
        return { ok: false };
      }
      const data = (await res.json()) as TurnstileResponse;
      if (!data.success) {
        // Cap the logged code list at 200 chars: the array is upstream-
        // controlled (we can't trust its size or content), and Cloudflare's
        // documented codes are short fixed identifiers — anything bigger is
        // either a protocol change or someone trying to bloat our logs.
        const codes = (data['error-codes'] ?? []).join(',') || 'no error codes';
        const safeCodes =
          codes.length > 200 ? `${codes.slice(0, 200)}…` : codes;
        // Warn (not debug) so operators see WHY tokens are rejected
        // without flipping the global log level. Common codes:
        //   `invalid-input-secret`     wrong/typo'd TURNSTILE_SECRET
        //   `invalid-input-response`   token rejected (hostname not in
        //                              widget's allow-list, token already
        //                              used, or site key + secret are
        //                              from different widgets)
        //   `timeout-or-duplicate`     token reused or expired (>5min)
        //   `missing-input-response`   frontend forgot to send the token
        this.logger.warn(`Turnstile rejected token: ${safeCodes}`);
        return { ok: false };
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Turnstile siteverify failed: ${msg}`);
      return { ok: false };
    } finally {
      clearTimeout(timeout);
    }
  }
}
