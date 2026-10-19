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

  it('reverts orphaned AI_EXTRACTING: with a prior preview → AWAITING_CONFIRMATION, else → AI_CHATTING', async () => {
    const h = makeService();
    await h.service.onApplicationBootstrap();

    const calls = h.importSession.updateMany.mock.calls as [
      {
        where: { status: string; totalRows?: { not: null } };
        data: { status: string };
      },
    ][];
    // [0]=VALIDATING flip, [1]=COMMITTING flip, [2]=refine recovery, [3]=first-turn recovery.
    const refineCall = calls[2][0];
    const firstCall = calls[3][0];

    expect(refineCall.where.status).toBe(ImportSessionStatus.AI_EXTRACTING);
    expect(refineCall.where.totalRows).toEqual({ not: null });
    expect(refineCall.data.status).toBe(
      ImportSessionStatus.AWAITING_CONFIRMATION,
    );

    // The remaining (no-preview) extraction sessions go back to AI_CHATTING; the
    // where has NO totalRows filter so it catches everything still AI_EXTRACTING.
    expect(firstCall.where.status).toBe(ImportSessionStatus.AI_EXTRACTING);
    expect(firstCall.where.totalRows).toBeUndefined();
    expect(firstCall.data.status).toBe(ImportSessionStatus.AI_CHATTING);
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
        // An abandoned AI chat / extraction (non-terminal) MUST be GC'd or it jams
        // the single-WIP slot forever + leaks its stored file text.
        ImportSessionStatus.AI_CHATTING,
        ImportSessionStatus.AI_EXTRACTING,
      ]),
    );
    // COMMITTED + FAILED are kept (audit / sticky-until-discarded).
    expect(statuses).not.toContain(ImportSessionStatus.COMMITTED);
    expect(statuses).not.toContain(ImportSessionStatus.FAILED);
  });
});
