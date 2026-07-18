import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { TagsService } from './tags.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Pins the convention-13 / ADR-09 soft-delete contract for tags:
 * delete archives (sets deletedAt) instead of hard-deleting, and every
 * read — the list and both ownership lookups — treats a soft-deleted
 * tag as if it does not exist.
 */

const mockPrisma = {
  tag: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
};

const activeTag = {
  id: 'tag-1',
  userId: 'user-1',
  name: 'Tech',
  color: '#3B82F6',
  deletedAt: null,
  createdAt: new Date('2026-01-15T00:00:00.000Z'),
  updatedAt: new Date('2026-01-15T00:00:00.000Z'),
};

const deletedTag = {
  ...activeTag,
  deletedAt: new Date('2026-02-01T00:00:00.000Z'),
};

describe('TagsService — soft-delete contract', () => {
  let service: TagsService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TagsService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<TagsService>(TagsService);
  });

  describe('findAll', () => {
    it('filters soft-deleted tags out of the list query', async () => {
      mockPrisma.tag.findMany.mockResolvedValue([activeTag]);

      const result = await service.findAll('user-1');

      expect(mockPrisma.tag.findMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', deletedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual([
        {
          id: 'tag-1',
          name: 'Tech',
          color: '#3B82F6',
          createdAt: '2026-01-15T00:00:00.000Z',
        },
      ]);
    });
  });

  describe('delete', () => {
    it('soft-deletes (sets deletedAt) and never issues a hard DELETE', async () => {
      mockPrisma.tag.findUnique.mockResolvedValue(activeTag);
      mockPrisma.tag.update.mockResolvedValue(deletedTag);

      await service.delete('tag-1', 'user-1');

      expect(mockPrisma.tag.update).toHaveBeenCalledWith({
        where: { id: 'tag-1' },
        data: { deletedAt: expect.any(Date) as Date },
      });
      expect(mockPrisma.tag.delete).not.toHaveBeenCalled();
    });

    it('404s on an already-soft-deleted tag', async () => {
      mockPrisma.tag.findUnique.mockResolvedValue(deletedTag);

      await expect(service.delete('tag-1', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrisma.tag.update).not.toHaveBeenCalled();
    });

    it("404s on another user's tag", async () => {
      mockPrisma.tag.findUnique.mockResolvedValue(activeTag);

      await expect(service.delete('tag-1', 'user-2')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrisma.tag.update).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('404s on a soft-deleted tag instead of resurrecting it', async () => {
      mockPrisma.tag.findUnique.mockResolvedValue(deletedTag);

      await expect(
        service.update('tag-1', 'user-1', { name: 'Renamed' }),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrisma.tag.update).not.toHaveBeenCalled();
    });

    it("404s on another user's tag", async () => {
      mockPrisma.tag.findUnique.mockResolvedValue(activeTag);

      await expect(
        service.update('tag-1', 'user-2', { name: 'Renamed' }),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrisma.tag.update).not.toHaveBeenCalled();
    });

    it('updates an active owned tag', async () => {
      mockPrisma.tag.findUnique.mockResolvedValue(activeTag);
      mockPrisma.tag.update.mockResolvedValue({
        ...activeTag,
        name: 'Renamed',
      });

      const result = await service.update('tag-1', 'user-1', {
        name: 'Renamed',
      });

      expect(mockPrisma.tag.update).toHaveBeenCalledWith({
        where: { id: 'tag-1' },
        data: { name: 'Renamed' },
      });
      expect(result.name).toBe('Renamed');
    });
  });
});
