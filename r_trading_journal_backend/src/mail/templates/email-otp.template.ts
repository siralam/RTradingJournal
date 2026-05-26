import { Locale } from './locale';

export interface EmailOtpTemplateParams {
  locale: Locale;
  /**
   * 6-digit code as a string (preserves any leading zeros — `000123` is a
   * valid OTP). Rendered as-is into the email body; the OTP screen on the
   * web side accepts the same string verbatim.
   */
  code: string;
  ttlMinutes: number;
}

export interface RenderedEmail {
  subject: string;
  text: string;
}

/**
 * Render the email-OTP message for the onboarding flow (signup + new-device
 * step-up). Mirrors `password-reset.template.ts`'s shape.
 *
 * Note we do NOT take a `recipientName`: codes are issued for emails that
 * may not yet correspond to a User row (signup path), so there is no name
 * to address the user by. The body stays a generic "Hi," — this matches
 * the design's "We sent a 6-digit code to {email}" framing which is itself
 * intentionally identity-free until the user proves email control.
 *
 * The code is rendered into BOTH the subject line and the body. The
 * subject placement is a deliberate UX choice (inbox preview shows the
 * code without the user opening the email — matches Google / GitHub /
 * Apple / Stripe). Known trade-off: the subject string is visible in
 * Resend's dashboard and webhook logs and any future audit-log feature
 * tapping `MailService.send`, so anyone with read access to those logs
 * can see live codes during the 10-minute TTL. Acceptable given the
 * online-only attack surface is gated by `EmailOtpService`'s 5-attempt
 * lock + Phase 5's CAPTCHA; revisit if the threat model tightens (e.g.
 * Resend log retention raises this above DB exfil in the threat ranking).
 */
export function renderEmailOtpEmail(
  params: EmailOtpTemplateParams,
): RenderedEmail {
  const { locale, code, ttlMinutes } = params;
  switch (locale) {
    case 'zh-TW':
      return renderZhTW(code, ttlMinutes);
    case 'en':
    default:
      return renderEn(code, ttlMinutes);
  }
}

function renderEn(code: string, ttlMinutes: number): RenderedEmail {
  const text = [
    'Hi,',
    '',
    'Use the code below to continue signing in to R Trading Journal:',
    '',
    code,
    '',
    `This code expires in ${ttlMinutes} minutes. If you didn't request it, you can safely ignore this email.`,
  ].join('\n');
  return {
    subject: `${code} is your R Trading Journal verification code`,
    text,
  };
}

function renderZhTW(code: string, ttlMinutes: number): RenderedEmail {
  const text = [
    '您好，',
    '',
    '請使用以下驗證碼繼續登入 R Trading Journal：',
    '',
    code,
    '',
    `此驗證碼將於 ${ttlMinutes} 分鐘後失效。若您並未提出此要求，可以安全地忽略本郵件。`,
  ].join('\n');
  return {
    subject: `${code} 是您的 R Trading Journal 驗證碼`,
    text,
  };
}
