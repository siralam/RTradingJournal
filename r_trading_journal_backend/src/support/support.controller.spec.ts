import { BadRequestException } from '@nestjs/common';
import { SupportError } from './support.constants';
import type { SupportRequest } from '@prisma/client';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { THROTTLER_NAMES } from '../common/throttler.config';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

type Part = { type: 'field'; fieldname: string; value: unknown };

function makeReq(fields: Record<string, string>, userAgent?: string) {
  const parts: Part[] = Object.entries(fields).map(([fieldname, value]) => ({
    type: 'field',
    fieldname,
    value,
  }));
  return {
    user: { id: 'user-1' },
    headers: userAgent === undefined ? {} : { 'user-agent': userAgent },
    isMultipart: () => true,
    parts: () =>
      (function* () {
        for (const p of parts) yield p;
      })(),
  } as unknown as AuthenticatedRequest;
}

type CreateCall = Parameters<SupportService['create']>;

const VALID = {
  type: 'HELP',
  category: 'BUG',
  title: 'It broke',
  content: 'Here is what happened.',
};

// @nestjs/throttler does not re-export its metadata-key constants from the
// package index, so the prefixes are spelled out. They are stable public
// behaviour of @Throttle (key = prefix + throttler name).
const THROTTLER_LIMIT = 'THROTTLER:LIMIT';
const THROTTLER_TTL = 'THROTTLER:TTL';

describe('SupportController', () => {
  let service: { create: jest.Mock };
  let controller: SupportController;

  beforeEach(() => {
    service = {
      create: jest.fn().mockResolvedValue({
        request: { id: 'req-1' } as SupportRequest,
        attachment: 'NONE',
      }),
    };
    controller = new SupportController(service as unknown as SupportService);
  });

  it('stores a valid submission against the authenticated user', async () => {
    await expect(
      controller.create(makeReq(VALID, 'Mozilla/5.0')),
    ).resolves.toEqual({ id: 'req-1', attachment: 'NONE' });
    const [[userId, input]] = service.create.mock.calls as CreateCall[];
    expect(userId).toBe('user-1');
    expect(input.userAgent).toBe('Mozilla/5.0');
    expect(input.dto).toMatchObject({ type: 'HELP', title: 'It broke' });
  });

  it('passes appVersion through when the client sent one', async () => {
    await controller.create(makeReq({ ...VALID, appVersion: '202608301200' }));
    const [[, input]] = service.create.mock.calls as CreateCall[];
    expect(input.dto.appVersion).toBe('202608301200');
  });

  it('passes the screenshot bytes to the service and returns its outcome', async () => {
    service.create.mockResolvedValueOnce({
      request: { id: 'req-1' } as SupportRequest,
      attachment: 'STORED',
    });
    const req = makeReq(VALID);
    const withFile = {
      ...req,
      parts: () =>
        (function* () {
          yield { type: 'field', fieldname: 'type', value: 'HELP' };
          yield { type: 'field', fieldname: 'category', value: 'BUG' };
          yield { type: 'field', fieldname: 'title', value: 'It broke' };
          yield { type: 'field', fieldname: 'content', value: 'Details.' };
          yield {
            type: 'file',
            fieldname: 'screenshot',
            file: { resume: jest.fn() },
            toBuffer: () => Promise.resolve(Buffer.from('PNGDATA')),
          };
        })(),
    } as unknown as AuthenticatedRequest;

    await expect(controller.create(withFile)).resolves.toEqual({
      id: 'req-1',
      attachment: 'STORED',
    });
    const [[, input]] = service.create.mock.calls as CreateCall[];
    expect(input.screenshot?.toString()).toBe('PNGDATA');
  });

  it('passes a missing User-Agent through as null, never as ""', async () => {
    await controller.create(makeReq(VALID));
    const [[, input]] = service.create.mock.calls as CreateCall[];
    expect(input.userAgent).toBeNull();
  });

  // The endpoint is multipart, so `req.body` is undefined and the GLOBAL
  // ValidationPipe sees nothing. These prove the controller's programmatic
  // pipe is doing the work — without it, an over-long title would reach
  // Postgres and surface as a 500.
  it('rejects an over-long title before it reaches the database', async () => {
    await expect(
      controller.create(makeReq({ ...VALID, title: 'x'.repeat(121) })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('reports validation failures with the same errorCode shape as multipart failures', async () => {
    // One vocabulary for the endpoint: a client switching on `errorCode` must
    // not fall through to a generic message for the commonest failures.
    const error: unknown = await controller
      .create(makeReq({ ...VALID, title: 'x'.repeat(121), content: '' }))
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      response: {
        errorCode: SupportError.INVALID_FIELDS,
        fields: expect.arrayContaining(['title', 'content']) as string[],
      },
    });
  });

  it('rejects an unknown category', async () => {
    await expect(
      controller.create(makeReq({ ...VALID, category: 'BILLING' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('rejects a missing required field', async () => {
    const withoutContent: Record<string, string> = { ...VALID };
    delete withoutContent.content;
    await expect(
      controller.create(makeReq(withoutContent)),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ignores a client-supplied userId instead of trusting it', async () => {
    await expect(
      controller.create(makeReq({ ...VALID, userId: 'someone-else' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(service.create).not.toHaveBeenCalled();
  });

  describe('rate limiting', () => {
    // Reading decorator metadata off the method reference; it is never
    // invoked here, so the unbound-method concern does not apply.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const handler = SupportController.prototype.create;

    it('names a throttler that is actually registered', () => {
      // ThrottlerGuard looks up overrides per REGISTERED throttler name. An
      // entry naming a throttler that does not exist is discarded with no
      // error, leaving the endpoint with no per-user limit at all — the
      // failure this assertion exists to catch.
      const named = THROTTLER_NAMES.filter(
        (name) =>
          Reflect.getMetadata(THROTTLER_LIMIT + name, handler) !== undefined,
      );
      // Names the specific throttler, not merely "some registered one" — the
      // numbers asserted below belong to `sustained` and would silently move
      // to a different window if the override were renamed.
      expect(named).toEqual(['sustained']);
    });

    it('allows 5 submissions per hour', () => {
      expect(Reflect.getMetadata(THROTTLER_LIMIT + 'sustained', handler)).toBe(
        5,
      );
      expect(Reflect.getMetadata(THROTTLER_TTL + 'sustained', handler)).toBe(
        60 * 60 * 1000,
      );
    });

    it('applies the per-user guard AFTER the auth guard that populates req.user', () => {
      // Order matters: UserThrottlerGuard reads req.user, so listing it before
      // JwtAuthGuard would silently fall back to a shared per-IP budget.
      const classGuards: unknown[] =
        (Reflect.getMetadata('__guards__', SupportController) as unknown[]) ??
        [];
      const methodGuards: unknown[] =
        (Reflect.getMetadata('__guards__', handler) as unknown[]) ?? [];
      expect(classGuards).toContain(JwtAuthGuard);
      expect(methodGuards).toContain(UserThrottlerGuard);
    });
  });
});
