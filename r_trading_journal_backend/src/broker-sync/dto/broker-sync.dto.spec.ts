import { ValidationPipe } from '@nestjs/common';
import { VALIDATION_PIPE_OPTIONS } from '../../common/validation-pipe.options';
import {
  UpsertFutuConnectionDto,
  UpsertIbkrConnectionDto,
} from './broker-connection.dto';
import {
  ListBrokerPendingItemsQueryDto,
  UpdateBrokerPendingItemDto,
} from './broker-sync.dto';

const pipe = new ValidationPipe(VALIDATION_PIPE_OPTIONS);

async function transformBody<T>(
  metatype: new () => T,
  payload: unknown,
): Promise<T> {
  return (await pipe.transform(payload, { type: 'body', metatype })) as T;
}

async function transformQuery<T>(
  metatype: new () => T,
  payload: unknown,
): Promise<T> {
  return (await pipe.transform(payload, { type: 'query', metatype })) as T;
}

describe('broker-sync DTOs under global VALIDATION_PIPE_OPTIONS', () => {
  it('parses hasErrors=false/true accurately and rejects invalid strings', async () => {
    const falseRes = await transformQuery(ListBrokerPendingItemsQueryDto, {
      hasErrors: 'false',
    });
    expect(falseRes.hasErrors).toBe(false);

    const trueRes = await transformQuery(ListBrokerPendingItemsQueryDto, {
      hasErrors: 'true',
    });
    expect(trueRes.hasErrors).toBe(true);

    await expect(
      transformQuery(ListBrokerPendingItemsQueryDto, { hasErrors: 'bogus' }),
    ).rejects.toThrow();
  });

  it('rejects string "false" for autoSyncEnabled and invalid IANA timezones', async () => {
    await expect(
      transformBody(UpsertIbkrConnectionDto, {
        flexQueryId: '12345',
        autoSyncEnabled: 'false',
      }),
    ).rejects.toThrow();

    await expect(
      transformBody(UpsertIbkrConnectionDto, {
        flexQueryId: '12345',
        reportTimezone: 'Not/A_Zone',
      }),
    ).rejects.toThrow();

    const valid = await transformBody(UpsertIbkrConnectionDto, {
      flexQueryId: '12345',
      autoSyncEnabled: false,
      autoApproveEnabled: true,
      reportTimezone: 'US/Eastern',
    });
    expect(valid.autoSyncEnabled).toBe(false);
    expect(valid.autoApproveEnabled).toBe(true);

    await expect(
      transformBody(UpsertIbkrConnectionDto, {
        flexQueryId: '12345',
        autoApproveEnabled: 'false',
      }),
    ).rejects.toThrow();

    await expect(
      transformBody(UpsertFutuConnectionDto, {
        autoApproveEnabled: 'false',
      }),
    ).rejects.toThrow();

    const validFutu = await transformBody(UpsertFutuConnectionDto, {
      autoApproveEnabled: false,
    });
    expect(validFutu.autoApproveEnabled).toBe(false);
  });

  it('rejects array draft payloads and non-UUID tags', async () => {
    await expect(
      transformBody(UpdateBrokerPendingItemDto, { draft: [] }),
    ).rejects.toThrow();

    await expect(
      transformBody(UpdateBrokerPendingItemDto, {
        draft: { tags: ['not-a-uuid'] },
      }),
    ).rejects.toThrow();

    const valid = await transformBody(UpdateBrokerPendingItemDto, {
      draft: { tags: ['11111111-1111-4111-8111-111111111111'] },
    });
    expect(valid.draft?.tags).toEqual(['11111111-1111-4111-8111-111111111111']);
  });
});
