import { SupportRequestCategory, SupportRequestType } from '@prisma/client';
import { SupportService } from './support.service';
import type { PrismaService } from '../prisma/prisma.service';
import { SUPPORT_USER_AGENT_MAX } from './support.constants';

describe('SupportService', () => {
  let create: jest.Mock;
  let service: SupportService;

  const dto = {
    type: SupportRequestType.FEEDBACK,
    category: SupportRequestCategory.FEATURE_REQUEST,
    title: 'Add a dark mode toggle to the header',
    content: 'It would save a trip into settings.',
  };

  beforeEach(() => {
    create = jest.fn().mockResolvedValue({ id: 'req-1' });
    service = new SupportService({
      supportRequest: { create },
    } as unknown as PrismaService);
  });

  function dataOf(): Record<string, unknown> {
    return (create.mock.calls as [{ data: Record<string, unknown> }][])[0][0]
      .data;
  }

  it('stores the submission against the given user', async () => {
    await service.create('user-1', { dto, userAgent: 'Firefox/1' });
    expect(dataOf()).toMatchObject({
      userId: 'user-1',
      type: SupportRequestType.FEEDBACK,
      category: SupportRequestCategory.FEATURE_REQUEST,
      title: dto.title,
      content: dto.content,
      userAgent: 'Firefox/1',
    });
  });

  it('records an absent appVersion as null, never as an empty string', async () => {
    await service.create('user-1', { dto, userAgent: null });
    expect(dataOf().appVersion).toBeNull();
  });

  it('records an absent User-Agent as null', async () => {
    await service.create('user-1', { dto, userAgent: null });
    expect(dataOf().userAgent).toBeNull();
  });

  it('treats a blank User-Agent as absent rather than storing ""', async () => {
    await service.create('user-1', { dto, userAgent: '   ' });
    expect(dataOf().userAgent).toBeNull();
  });

  it('truncates an over-long User-Agent instead of losing the whole report', async () => {
    // The header is attacker-controlled and unbounded; the column is
    // VARCHAR(512), so an unbounded value would abort the insert. The UA is a
    // diagnostic hint that is never parsed, so clipping it is the right
    // trade — dropping the user's message would not be.
    await service.create('user-1', {
      dto,
      userAgent: 'U'.repeat(SUPPORT_USER_AGENT_MAX + 100),
    });
    expect(dataOf().userAgent).toHaveLength(SUPPORT_USER_AGENT_MAX);
  });

  it('strips control characters from the User-Agent rather than trusting the parser', () => {
    // This value never passes through a DTO, so IsStorableText does not see
    // it. A NUL here would abort the insert and lose the whole report.
    return service
      .create('user-1', { dto, userAgent: 'Mozilla\u00005.0\u001b[31m' })
      .then(() => {
        expect(dataOf().userAgent).toBe('Mozilla5.0[31m');
      });
  });

  it('propagates a database failure instead of reporting success', async () => {
    // The user must never be told the report was received when it was not.
    create.mockRejectedValueOnce(new Error('pool timeout'));
    await expect(
      service.create('user-1', { dto, userAgent: null }),
    ).rejects.toThrow('pool timeout');
  });
});
