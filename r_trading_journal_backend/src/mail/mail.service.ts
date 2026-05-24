import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

export interface SendMailParams {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Thin Resend SDK wrapper. Configuration is env-driven:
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
 * instead of dispatched. This keeps the password-reset flow demoable
 * without requiring real credentials.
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

  async send(params: SendMailParams): Promise<void> {
    if (!this.client) {
      this.logger.log(
        `[MAIL stub] to=${params.to} subject="${params.subject}"\n${params.text}`,
      );
      return;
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
      }
    } catch (err) {
      this.logger.error(
        `Failed to send mail to ${params.to}: ${(err as Error).message}`,
      );
    }
  }
}
