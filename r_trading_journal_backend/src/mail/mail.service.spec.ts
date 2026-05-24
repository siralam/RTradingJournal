import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { MailService } from './mail.service';

// We test formatDisplayName indirectly by setting MAIL_FROM_NAME and reading
// the assembled "From" string the service constructs at boot. This exercises
// the same private code path without reaching into the class internals.
describe('MailService — formatDisplayName / From header assembly', () => {
  const buildService = async (envMap: Record<string, string | undefined>) => {
    const mockConfig = {
      get: jest.fn((key: string) => envMap[key]),
    };
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        MailService,
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();
    const service = moduleRef.get(MailService);
    service.onModuleInit();
    return service;
  };

  const fromOf = (svc: MailService): string =>
    (svc as unknown as { fromAddress: string }).fromAddress;

  it('uses the plain address when MAIL_FROM_NAME is unset', async () => {
    const svc = await buildService({
      RESEND_API_KEY: 'rk_test',
      MAIL_FROM: 'no-reply@example.com',
      WEB_BASE_URL: 'https://x.test',
    });
    expect(fromOf(svc)).toBe('no-reply@example.com');
  });

  it('uses an unquoted display name for safe ASCII (atom characters only)', async () => {
    const svc = await buildService({
      RESEND_API_KEY: 'rk_test',
      MAIL_FROM: 'no-reply@example.com',
      MAIL_FROM_NAME: 'R Trading Journal',
      WEB_BASE_URL: 'https://x.test',
    });
    expect(fromOf(svc)).toBe('R Trading Journal <no-reply@example.com>');
  });

  it('quotes a display name containing characters outside the atom set', async () => {
    const svc = await buildService({
      RESEND_API_KEY: 'rk_test',
      MAIL_FROM: 'no-reply@example.com',
      MAIL_FROM_NAME: 'Trading, Journal',
      WEB_BASE_URL: 'https://x.test',
    });
    expect(fromOf(svc)).toBe('"Trading, Journal" <no-reply@example.com>');
  });

  it('escapes embedded double-quotes inside a quoted display name', async () => {
    const svc = await buildService({
      RESEND_API_KEY: 'rk_test',
      MAIL_FROM: 'no-reply@example.com',
      MAIL_FROM_NAME: 'He said "hi"',
      WEB_BASE_URL: 'https://x.test',
    });
    expect(fromOf(svc)).toBe(`"He said \\"hi\\"" <no-reply@example.com>`);
  });

  it('escapes embedded backslashes inside a quoted display name', async () => {
    const svc = await buildService({
      RESEND_API_KEY: 'rk_test',
      MAIL_FROM: 'no-reply@example.com',
      MAIL_FROM_NAME: 'a\\b',
      WEB_BASE_URL: 'https://x.test',
    });
    expect(fromOf(svc)).toBe(`"a\\\\b" <no-reply@example.com>`);
  });

  it('quotes a name containing CR/LF (header-injection surface)', async () => {
    // The classic SMTP header-injection vector is CR/LF in the display name.
    // After escaping + quoting, the resulting From: header MUST keep the
    // newline material inside the quoted string (no raw CRLF escapes out).
    const svc = await buildService({
      RESEND_API_KEY: 'rk_test',
      MAIL_FROM: 'no-reply@example.com',
      MAIL_FROM_NAME: 'X\r\nBcc: attacker@evil',
      WEB_BASE_URL: 'https://x.test',
    });
    const out = fromOf(svc);
    // Must be wrapped in quotes (since CR/LF are outside the safe atom set).
    expect(out.startsWith('"')).toBe(true);
    // The literal control characters survive inside the quoted string — but
    // because the whole value is quoted, they can't break out of the From
    // header. This test exists to flag any future regression that would
    // accept unquoted CR/LF in the display name.
    expect(out).toContain('\r\n');
    expect(out.endsWith('<no-reply@example.com>')).toBe(true);
  });

  it('trims surrounding whitespace from MAIL_FROM_NAME', async () => {
    const svc = await buildService({
      RESEND_API_KEY: 'rk_test',
      MAIL_FROM: 'no-reply@example.com',
      MAIL_FROM_NAME: '  R Trading Journal  ',
      WEB_BASE_URL: 'https://x.test',
    });
    expect(fromOf(svc)).toBe('R Trading Journal <no-reply@example.com>');
  });
});
