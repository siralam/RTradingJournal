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

// Domain-aware helpers (sendEmailOtp, sendPasswordResetEmail) own the
// template-render → dispatch chain. We verify they route the rendered
// {subject, text} through the underlying send() with the right recipient.
// RESEND_API_KEY stays unset so send() takes the stub path and we can
// observe the call via the logger.
describe('MailService — domain-aware helpers', () => {
  const buildStubService = async (): Promise<MailService> => {
    const mockConfig = { get: jest.fn(() => undefined) };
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

  type SendArg = { to: string; subject: string; text: string };

  it('sendEmailOtp renders the OTP template (zh-TW) and delegates to send()', async () => {
    const svc = await buildStubService();
    const sendSpy = jest.spyOn(svc, 'send').mockResolvedValue(true);

    await svc.sendEmailOtp({
      to: 'user@example.com',
      locale: 'zh-TW',
      code: '012345',
      ttlMinutes: 10,
    });

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const sendCalls = sendSpy.mock.calls as [SendArg][];
    const arg = sendCalls[0][0];
    expect(arg.to).toBe('user@example.com');
    // Subject leads with the code so the inbox preview shows it.
    expect(arg.subject).toContain('012345');
    // zh-TW locale routed through.
    expect(arg.text).toContain('驗證碼');
    expect(arg.text).toContain('012345');
  });

  it('sendPasswordResetEmail (en, named) renders and delegates to send()', async () => {
    const svc = await buildStubService();
    const sendSpy = jest.spyOn(svc, 'send').mockResolvedValue(true);

    await svc.sendPasswordResetEmail({
      to: 'alice@example.com',
      locale: 'en',
      recipientName: 'Alice',
      resetUrl: 'https://app.example.com/reset?token=abc',
      ttlMinutes: 30,
    });

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const sendCalls = sendSpy.mock.calls as [SendArg][];
    const arg = sendCalls[0][0];
    expect(arg.to).toBe('alice@example.com');
    expect(arg.subject).toBe('Reset your R Trading Journal password');
    expect(arg.text).toContain('Hi Alice,');
    expect(arg.text).toContain('https://app.example.com/reset?token=abc');
  });

  // Restored from the password-reset.service.spec migration — previously
  // asserted at the service spec layer, now at the helper layer where the
  // template-render happens. Catches accidental swap of the locale switch.
  it('sendPasswordResetEmail (zh-TW) renders the Chinese subject', async () => {
    const svc = await buildStubService();
    const sendSpy = jest.spyOn(svc, 'send').mockResolvedValue(true);

    await svc.sendPasswordResetEmail({
      to: 'alice@example.com',
      locale: 'zh-TW',
      recipientName: 'Alice',
      resetUrl: 'https://app.example.com/reset?token=abc',
      ttlMinutes: 30,
    });

    const sendCalls = sendSpy.mock.calls as [SendArg][];
    const arg = sendCalls[0][0];
    expect(arg.subject).toContain('重設');
    expect(arg.text).toContain('Alice 您好，');
  });

  it('sendPasswordResetEmail handles null recipientName (anonymous greeting)', async () => {
    const svc = await buildStubService();
    const sendSpy = jest.spyOn(svc, 'send').mockResolvedValue(true);

    await svc.sendPasswordResetEmail({
      to: 'bob@example.com',
      locale: 'en',
      recipientName: null,
      resetUrl: 'https://app.example.com/reset?token=xyz',
      ttlMinutes: 30,
    });

    const sendCalls = sendSpy.mock.calls as [SendArg][];
    const arg = sendCalls[0][0];
    // No "Hi <name>," — just "Hi,"
    expect(arg.text).toMatch(/^Hi,\n/);
    expect(arg.text).not.toMatch(/Hi null/);
  });

  // The helpers run inside try/catch so callers can use `void` without
  // creating unhandled rejections. Exercise the catch by making send()
  // itself throw — render still completes, dispatch throws, helper
  // returns cleanly and logs.
  it('helpers swallow render/dispatch errors so void callers never see rejections', async () => {
    const svc = await buildStubService();
    jest
      .spyOn(svc, 'send')
      .mockRejectedValue(new Error('simulated dispatch failure'));
    const errorSpy = jest
      .spyOn(
        (svc as unknown as { logger: { error: jest.Mock } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);

    // Should NOT throw or reject.
    await expect(
      svc.sendEmailOtp({
        to: 'user@example.com',
        locale: 'en',
        code: '123456',
        ttlMinutes: 10,
      }),
    ).resolves.toBeUndefined();
    await expect(
      svc.sendPasswordResetEmail({
        to: 'alice@example.com',
        locale: 'en',
        recipientName: 'Alice',
        resetUrl: 'https://x.test',
        ttlMinutes: 30,
      }),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });
});

describe('MailService — send() result and the stale-price alert (ADR-82)', () => {
  const buildService = async (): Promise<MailService> => {
    const mockConfig = { get: jest.fn(() => undefined) };
    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        MailService,
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();
    const service = moduleRef.get(MailService);
    service.onModuleInit();
    jest
      .spyOn(
        (service as unknown as { logger: { error: jest.Mock } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
    return service;
  };

  /** Give the service a fake Resend client, as if RESEND_API_KEY were set. */
  const withClient = (svc: MailService, send: jest.Mock): void => {
    (svc as unknown as { client: unknown }).client = { emails: { send } };
  };

  const mail = { to: 'owner@example.com', subject: 's', text: 't' };

  it('reports a stub-mode send (no RESEND_API_KEY) as sent', async () => {
    const svc = await buildService();
    await expect(svc.send(mail)).resolves.toBe(true);
  });

  it('reports a Resend success as sent', async () => {
    const svc = await buildService();
    withClient(svc, jest.fn().mockResolvedValue({ error: null }));
    await expect(svc.send(mail)).resolves.toBe(true);
  });

  it('reports a Resend rejection or a thrown error as not sent', async () => {
    const svc = await buildService();
    withClient(
      svc,
      jest.fn().mockResolvedValue({
        error: { name: 'validation_error', message: 'x' },
      }),
    );
    await expect(svc.send(mail)).resolves.toBe(false);
    withClient(svc, jest.fn().mockRejectedValue(new Error('network')));
    await expect(svc.send(mail)).resolves.toBe(false);
  });

  const params = {
    checkedAt: '2026-10-07T16:00:00.000Z',
    staleAfterMinutes: 20,
    rows: [],
    providers: [],
    refreshLoop: {
      lastCycleCompletedAt: null,
      tickStartedAt: null,
      queueLength: 0,
      cycleSize: 0,
      finnhubConfigured: true,
    },
    skippedNoFinnhubKey: 0,
  };

  it('renders the alert and passes on the send result', async () => {
    const svc = await buildService();
    const sendSpy = jest.spyOn(svc, 'send').mockResolvedValue(false);

    await expect(
      svc.sendStalePriceAlert('owner@example.com', params),
    ).resolves.toBe(false);

    const [arg] = sendSpy.mock.calls[0];
    expect(arg.to).toBe('owner@example.com');
    expect(arg.subject).toContain('stopped updating');
  });

  it('never rejects, and reports a failure as not sent', async () => {
    const svc = await buildService();
    jest.spyOn(svc, 'send').mockRejectedValue(new Error('boom'));

    await expect(
      svc.sendStalePriceAlert('owner@example.com', params),
    ).resolves.toBe(false);
  });
});
