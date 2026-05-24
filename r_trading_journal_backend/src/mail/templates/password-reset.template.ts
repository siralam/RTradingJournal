import { Locale } from './locale';

export interface PasswordResetTemplateParams {
  locale: Locale;
  recipientName: string | null;
  resetUrl: string;
  ttlMinutes: number;
}

export interface RenderedEmail {
  subject: string;
  text: string;
}

export function renderPasswordResetEmail(
  params: PasswordResetTemplateParams,
): RenderedEmail {
  const { locale, recipientName, resetUrl, ttlMinutes } = params;
  switch (locale) {
    case 'zh-TW':
      return renderZhTW(recipientName, resetUrl, ttlMinutes);
    case 'en':
    default:
      return renderEn(recipientName, resetUrl, ttlMinutes);
  }
}

function renderEn(
  name: string | null,
  resetUrl: string,
  ttlMinutes: number,
): RenderedEmail {
  const greeting = name ? `Hi ${name},` : 'Hi,';
  const text = [
    greeting,
    '',
    'We received a request to reset the password for your R Trading Journal account.',
    `Use the link below to choose a new password. The link expires in ${ttlMinutes} minutes and can only be used once.`,
    '',
    resetUrl,
    '',
    `If you didn't request this, you can safely ignore this email — your password will stay the same.`,
  ].join('\n');
  return {
    subject: 'Reset your R Trading Journal password',
    text,
  };
}

function renderZhTW(
  name: string | null,
  resetUrl: string,
  ttlMinutes: number,
): RenderedEmail {
  const greeting = name ? `${name} 您好，` : '您好，';
  const text = [
    greeting,
    '',
    '我們收到了重設您 R Trading Journal 帳戶密碼的要求。',
    `請使用以下連結設定新密碼。此連結將於 ${ttlMinutes} 分鐘後失效，且僅可使用一次。`,
    '',
    resetUrl,
    '',
    '若您並未提出此要求，可以安全地忽略本郵件，您的密碼將不會變動。',
  ].join('\n');
  return {
    subject: '重設您的 R Trading Journal 密碼',
    text,
  };
}
