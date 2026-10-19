import { NotFoundException } from '@nestjs/common';
import { SupportRequestCategory, SupportRequestType } from '@prisma/client';
import { AdminSupportService } from './admin-support.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { SupportUploadsStorageService } from '../storage/support-uploads-storage.service';

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'req-1',
    type: SupportRequestType.HELP,
    category: SupportRequestCategory.BUG,
    title: 'Dashboard shows --',
    content: 'It happened after I added a position.',
    appVersion: '202609010000',
    userAgent: 'Firefox/1',
    attachment: 'STORED',
    attachmentKey: 'support/202609/abc.png',
    attachmentMimeType: 'image/png',
    attachmentBytes: 1234,
    deletedAt: null,
    createdAt: new Date('2026-09-01T12:00:00.000Z'),
    user: { email: 'friend@example.com' },
    ...over,
  };
}

describe('AdminSupportService', () => {
  let count: jest.Mock;
  let findMany: jest.Mock;
  let findFirst: jest.Mock;
  let getObject: jest.Mock;
  let isConfigured: boolean;
  let service: AdminSupportService;

  beforeEach(() => {
    count = jest.fn().mockResolvedValue(1);
    findMany = jest.fn().mockResolvedValue([row()]);
    findFirst = jest.fn().mockResolvedValue(row());
    getObject = jest.fn().mockResolvedValue(Buffer.from('PNGBYTES'));
    isConfigured = true;
    service = new AdminSupportService(
      {
        supportRequest: { count, findMany, findFirst },
      } as unknown as PrismaService,
      {
        getObject,
        get isConfigured() {
          return isConfigured;
        },
      } as unknown as SupportUploadsStorageService,
    );
  });

  const query = { page: 1, pageSize: 50 };

  describe('listRequests', () => {
    it('returns newest first with the standard pagination envelope', async () => {
      const result = await service.listRequests(query);
      expect(result.pagination).toEqual({
        page: 1,
        pageSize: 50,
        totalItems: 1,
        totalPages: 1,
      });
      const [[args]] = findMany.mock.calls as [{ orderBy: unknown }][];
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    });

    it('excludes soft-deleted rows (convention #13)', async () => {
      await service.listRequests(query);
      const [[args]] = findMany.mock.calls as [
        { where: Record<string, unknown> },
      ][];
      expect(args.where).toMatchObject({ deletedAt: null });
      const [[countArgs]] = count.mock.calls as [
        { where: Record<string, unknown> },
      ][];
      expect(countArgs.where).toMatchObject({ deletedAt: null });
    });

    it('omits the full message from list rows', async () => {
      // A 4000-character body per row would dominate a scanning view.
      const [item] = (await service.listRequests(query)).data;
      expect(item).not.toHaveProperty('content');
      expect(item.title).toBe('Dashboard shows --');
      expect(item.userEmail).toBe('friend@example.com');
    });

    it('filters by type and category only when asked', async () => {
      await service.listRequests(query);
      const [[unfiltered]] = findMany.mock.calls as [
        { where: Record<string, unknown> },
      ][];
      expect(unfiltered.where).not.toHaveProperty('type');

      findMany.mockClear();
      await service.listRequests({
        ...query,
        type: SupportRequestType.FEEDBACK,
        category: SupportRequestCategory.OTHER,
      });
      const [[filtered]] = findMany.mock.calls as [
        { where: Record<string, unknown> },
      ][];
      expect(filtered.where).toMatchObject({
        type: SupportRequestType.FEEDBACK,
        category: SupportRequestCategory.OTHER,
      });
    });

    it('reports one page when there is nothing, matching the sibling lists', async () => {
      // "Page 1 of 0" is not a thing; every other admin list floors this at 1.
      count.mockResolvedValueOnce(0);
      findMany.mockResolvedValueOnce([]);
      const result = await service.listRequests(query);
      expect(result.pagination.totalPages).toBe(1);
    });

    it('breaks ties on id so pages cannot overlap', async () => {
      await service.listRequests(query);
      const [[args]] = findMany.mock.calls as [{ orderBy: unknown }][];
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    });

    it('paginates from the requested page', async () => {
      await service.listRequests({ page: 3, pageSize: 20 });
      const [[args]] = findMany.mock.calls as [
        { skip: number; take: number },
      ][];
      expect(args).toMatchObject({ skip: 40, take: 20 });
    });

    it('surfaces a FAILED attachment so triage knows the screenshot was lost', async () => {
      // The submitter was told it was not saved and may still write "see the
      // attached image".
      findMany.mockResolvedValueOnce([
        row({ attachment: 'FAILED', attachmentKey: null }),
      ]);
      const [item] = (await service.listRequests(query)).data;
      expect(item.attachment).toBe('FAILED');
    });
  });

  describe('getRequest', () => {
    it('includes the full message and the captured context', async () => {
      const detail = await service.getRequest('req-1');
      expect(detail).toMatchObject({
        content: 'It happened after I added a position.',
        appVersion: '202609010000',
        userAgent: 'Firefox/1',
        attachmentMimeType: 'image/png',
        attachmentBytes: 1234,
      });
    });

    it('404s for an unknown request', async () => {
      findFirst.mockResolvedValueOnce(null);
      await expect(service.getRequest('nope')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('asks the database to exclude soft-deleted rows', async () => {
      // Asserting the QUERY, not the mock's answer: a test that only checks
      // "null in, 404 out" stays green if the deletedAt filter is deleted,
      // which would make soft-deleted submissions readable again.
      await service.getRequest('req-1');
      const [[args]] = findFirst.mock.calls as [
        { where: Record<string, unknown> },
      ][];
      expect(args.where).toMatchObject({ id: 'req-1', deletedAt: null });
    });
  });

  describe('getAttachment', () => {
    it('returns the stored bytes', async () => {
      const attachment = await service.getAttachment('req-1');
      expect(attachment.body.toString()).toBe('PNGBYTES');
      expect(getObject).toHaveBeenCalledWith('support/202609/abc.png');
    });

    it('reports the STORED type, never anything the uploader claimed', async () => {
      const attachment = await service.getAttachment('req-1');
      expect(attachment.contentType).toBe('image/png');
    });

    it('names the download from the stored type, not from the uploader', async () => {
      expect((await service.getAttachment('req-1')).filename).toBe(
        'screenshot-req-1.png',
      );
      findFirst.mockResolvedValueOnce(
        row({ attachmentMimeType: 'image/webp' }),
      );
      expect((await service.getAttachment('req-1')).filename).toBe(
        'screenshot-req-1.webp',
      );
    });

    it('excludes soft-deleted rows when resolving the attachment', async () => {
      // Without this, a soft-deleted request's screenshot stays readable.
      await service.getAttachment('req-1');
      const [[args]] = findFirst.mock.calls as [
        { where: Record<string, unknown> },
      ][];
      expect(args.where).toMatchObject({ deletedAt: null });
    });

    it('404s when the request has no screenshot', async () => {
      findFirst.mockResolvedValueOnce(
        row({
          attachment: 'NONE',
          attachmentKey: null,
          attachmentMimeType: null,
        }),
      );
      await expect(service.getAttachment('req-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(getObject).not.toHaveBeenCalled();
    });

    it('404s when the screenshot was attached but never stored', async () => {
      findFirst.mockResolvedValueOnce(
        row({ attachment: 'FAILED', attachmentKey: null }),
      );
      await expect(service.getAttachment('req-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('404s when the row says STORED but the object is gone', async () => {
      // Not an anomaly: DEPLOY.md recommends a bucket lifecycle rule and a
      // retention cron is planned, so a row can outlive its object. The
      // documented contract is 404, not a 500 logged as a server fault.
      getObject.mockResolvedValueOnce(null);
      await expect(service.getAttachment('req-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('404s rather than reading from storage that is not configured', async () => {
      isConfigured = false;
      await expect(service.getAttachment('req-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(getObject).not.toHaveBeenCalled();
    });
  });
});
