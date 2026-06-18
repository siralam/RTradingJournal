import { ImportSessionStatus } from '@prisma/client';
import { ImportCleanupService } from './import-cleanup.service';
import {
  ImportCommitFailure,
  ImportValidationFailure,
} from './import.constants';

function makeService() {
  const importSession = {
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const importSessionUpload = {
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const prisma = {
    importSession,
    importSessionUpload,
  } as unknown as ConstructorParameters<typeof ImportCleanupService>[0];
  const service = new ImportCleanupService(prisma);
  return { service, importSession, importSessionUpload };
}

describe('ImportCleanupService boot sweep', () => {
  it('flips orphaned VALIDATING → VALIDATION_FAILED and COMMITTING → FAILED, then clears stale uploads', async () => {
    const h = makeService();
    h.importSession.updateMany
      .mockResolvedValueOnce({ count: 2 }) // VALIDATING flip
      .mockResolvedValueOnce({ count: 1 }); // COMMITTING flip

    await h.service.onApplicationBootstrap();

    const [validatingCall, committingCall] = h.importSession.updateMany.mock
      .calls as [
      {
        where: { status: string };
        data: { status: string; failureReason: string };
      },
    ][];

    expect(validatingCall[0].where.status).toBe(ImportSessionStatus.VALIDATING);
    expect(validatingCall[0].data.status).toBe(
      ImportSessionStatus.VALIDATION_FAILED,
    );
    expect(validatingCall[0].data.failureReason).toBe(
      ImportValidationFailure.VALIDATION_INTERRUPTED,
    );

    expect(committingCall[0].where.status).toBe(ImportSessionStatus.COMMITTING);
    expect(committingCall[0].data.status).toBe(ImportSessionStatus.FAILED);
    expect(committingCall[0].data.failureReason).toBe(
      ImportCommitFailure.COMMIT_INTERRUPTED,
    );

    // Any upload not tied to a still-VALIDATING session is dropped.
    expect(h.importSessionUpload.deleteMany).toHaveBeenCalledWith({
      where: { session: { status: { not: ImportSessionStatus.VALIDATING } } },
    });
  });

  it('still clears stale uploads even when nothing needed flipping', async () => {
    const h = makeService();
    await h.service.onApplicationBootstrap();
    expect(h.importSessionUpload.deleteMany).toHaveBeenCalledTimes(1);
  });
});

describe('ImportCleanupService daily expiry sweep', () => {
  it('GCs every expired non-audit status incl. orphaned VALIDATING / COMMITTING', async () => {
    const h = makeService();
    h.importSession.deleteMany.mockResolvedValue({ count: 3 });

    await h.service.sweepExpiredSessions();

    const calls = h.importSession.deleteMany.mock.calls as [
      { where: { status: { in: ImportSessionStatus[] } } },
    ][];
    const statuses = calls[0][0].where.status.in;
    expect(statuses).toEqual(
      expect.arrayContaining([
        ImportSessionStatus.VALIDATING,
        ImportSessionStatus.AWAITING_CONFIRMATION,
        ImportSessionStatus.VALIDATION_FAILED,
        ImportSessionStatus.COMMITTING,
        ImportSessionStatus.DISCARDED,
        // An abandoned AI chat (non-terminal) MUST be GC'd or it jams the
        // single-WIP slot forever + leaks its stored file text.
        ImportSessionStatus.AI_CHATTING,
      ]),
    );
    // COMMITTED + FAILED are kept (audit / sticky-until-discarded).
    expect(statuses).not.toContain(ImportSessionStatus.COMMITTED);
    expect(statuses).not.toContain(ImportSessionStatus.FAILED);
  });
});
