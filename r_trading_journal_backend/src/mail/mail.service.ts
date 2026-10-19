import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';
import type { Locale } from './templates/locale';
import { renderPasswordResetEmail } from './templates/password-reset.template';
import { renderEmailOtpEmail } from './templates/email-otp.template';
import { renderStalePriceAlertEmail } from './templates/stale-price-alert.template';
import type { StalePriceAlertParams } from './templates/stale-price-alert.template';

export interface SendMailParams {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SendPasswordResetEmailParams {
  to: string;
  locale: Locale;
  recipientName: string | null;
  resetUrl: string;
  ttlMinutes: number;
}

export interface SendEmailOtpParams {
  to: string;
  locale: Locale;
  code: string;
  ttlMinutes: number;
}

/**
 * Mail orchestration on top of Resend. Two layers:
 *
 *   1. Domain-aware helpers (`sendPasswordResetEmail`, `sendEmailOtp`, …)
 *      own the template-render → dispatch chain so callers don't import
 *      `templates/*` directly. Add a new helper here whenever a new email
 *      type is introduced rather than rendering inline at the call site
 *      — this is the single chokepoint future transversal features
 *      (queueing, audit log, preview) will hook into.
 *   2. `send()` is the low-level Resend wrapper. Public as an escape
 *      hatch but prefer a helper. It resolves `true` when the mail was
 *      handed to Resend (or logged, in stub mode) and `false` when it was
 *      not — for a caller that must only record "sent" after a real send.
 *
 * Both layers swallow all errors internally and log them so callers can
 * fire-and-forget with `void` — the anti-enumeration timing property the
 * onboarding flow relies on depends on this.
 *
 * Configuration is env-driven:
 *
 *   RESEND_API_KEY   (required to enable real email; create at resend.com)
 *   MAIL_FROM        (sender address — must be on a domain you've verified
 *                     in Resend, e.g. "no-reply@yourdomain.com". Falls back
 *                     to Resend's shared sandbox sender "onboarding@resend.dev"
 *                     which can only deliver to your Resend account email.)
 *   MAIL_FROM_NAME   (display name shown next to the address in the inbox,
 *                     e.g. "R Trading Journal". Optional; defaults to none.)
 *
 * If RESEND_API_KEY is unset (e.g. local dev), every send() is logged
 * instead of dispatched. This keeps the password-reset / OTP flows
 * demoable without requiring real credentials.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private client: Resend | null = null;
  private fromAddress = 'onboarding@resend.dev';

  constructor(private readonly config: ConfigService) {}

  onModuleInit(): void {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    if (!apiKey) {
      this.logger.warn(
        'RESEND_API_KEY not set — MailService will log messages instead of sending them.',
      );
      return;
    }

    this.client = new Resend(apiKey);
    const address =
      this.config.get<string>('MAIL_FROM') ?? 'onboarding@resend.dev';
    const displayName = this.config.get<string>('MAIL_FROM_NAME')?.trim();
    // RFC 5322 display-name syntax: `Name <addr@host>`. Quote the name if it
    // contains characters that would otherwise be invalid in a phrase.
    this.fromAddress = displayName
      ? `${this.formatDisplayName(displayName)} <${address}>`
      : address;

    if (address === 'onboarding@resend.dev') {
      this.logger.warn(
        'MAIL_FROM unset — using Resend sandbox sender. ' +
          'Emails will only deliver to your Resend account email. ' +
          'Verify a domain and set MAIL_FROM to send to real users.',
      );
    }

    // With real email enabled, a missing WEB_BASE_URL means the reset email
    // contains "(set WEB_BASE_URL) token=..." — a working token wrapped in
    // an unusable URL. Warn loudly at boot so operators catch this before a
    // user does. Dev (no RESEND_API_KEY) hits the stub path and is unaffected.
    if (!this.config.get<string>('WEB_BASE_URL')) {
      this.logger.warn(
        'WEB_BASE_URL is not set but Resend is configured — password-reset ' +
          'emails will contain a placeholder URL instead of a clickable link. ' +
          'Set WEB_BASE_URL to the public web origin (e.g. https://yourdomain.com).',
      );
    }
  }

  private formatDisplayName(name: string): string {
    // Escape backslashes and quotes, then wrap in double-quotes whenever the
    // name contains any character outside the safe RFC 5322 "atom" set.
    const SAFE_RE = /^[A-Za-z0-9 !#$%&'*+\-/=?^_`{|}~]+$/;
    if (SAFE_RE.test(name)) return name;
    const escaped = name.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}"`;
  }

  /**
   * Send the onboarding email-OTP message. Caller resolves the recipient's
   * locale (typically via `resolveLocale(user.settings?.preferredLanguage)`
   * if the user exists, else `DEFAULT_LOCALE`).
   *
   * Fire-and-forget at call sites that need constant-time anti-enumeration
   * (e.g. `/auth/email-status`) — wrap with `void` so the mail round-trip
   * doesn't influence response wall-clock. Render errors (e.g. a future
   * template-refactor regression) are caught here so the helper never
   * rejects; `send()` already does the same for dispatch errors. The
   * fire-and-forget contract holds end-to-end.
   */
  async sendEmailOtp(params: SendEmailOtpParams): Promise<void> {
    try {
      const { to, locale, code, ttlMinutes } = params;
      const { subject, text } = renderEmailOtpEmail({
        locale,
        code,
        ttlMinutes,
      });
      await this.send({ to, subject, text });
    } catch (err) {
      this.logger.error(
        `sendEmailOtp render/dispatch failed for ${params.to}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Send the password-reset email. Caller pre-builds `resetUrl` (we don't
   * know the WEB_BASE_URL convention or token format here) and resolves
   * the recipient's locale + name from the User row. Same swallow-and-log
   * contract as `sendEmailOtp`.
   */
  async sendPasswordResetEmail(
    params: SendPasswordResetEmailParams,
  ): Promise<void> {
    try {
      const { to, locale, recipientName, resetUrl, ttlMinutes } = params;
      const { subject, text } = renderPasswordResetEmail({
        locale,
        recipientName,
        resetUrl,
        ttlMinutes,
      });
      await this.send({ to, subject, text });
    } catch (err) {
      this.logger.error(
        `sendPasswordResetEmail render/dispatch failed for ${params.to}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * Operator alert: live stock prices stopped updating (ADR-82). Resolves
   * whether the mail went out, because the alarm records "reported" only
   * after a real send — a failed send must not silence it for a day. Never
   * rejects. Like every email, `send()` logs the recipient when a send fails
   * (and in stub mode).
   */
  async sendStalePriceAlert(
    to: string,
    params: StalePriceAlertParams,
  ): Promise<boolean> {
    try {
      const { subject, text } = renderStalePriceAlertEmail(params);
      return await this.send({ to, subject, text });
    } catch (err) {
      this.logger.error(
        `sendStalePriceAlert render/dispatch failed: ${(err as Error).message}`,
      );
      return false;
    }
  }

  async send(params: SendMailParams): Promise<boolean> {
    if (!this.client) {
      this.logger.log(
        `[MAIL stub] to=${params.to} subject="${params.subject}"\n${params.text}`,
      );
      return true;
    }

    // Never let mail failures bubble up as 5xx to the caller; the calling
    // flow has already committed its DB state. Operators see this in logs.
    try {
      const { error } = await this.client.emails.send({
        from: this.fromAddress,
        to: params.to,
        subject: params.subject,
        text: params.text,
        html: params.html,
      });
      if (error) {
        this.logger.error(
          `Resend rejected mail to ${params.to}: ${error.name} — ${error.message}`,
        );
        return false;
      }
      return true;
    } catch (err) {
      this.logger.error(
        `Failed to send mail to ${params.to}: ${(err as Error).message}`,
      );
      return false;
    }
  }
}
