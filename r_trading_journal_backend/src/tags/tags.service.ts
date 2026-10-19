import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTagDto } from './dto/create-tag.dto';
import { UpdateTagDto } from './dto/update-tag.dto';

@Injectable()
export class TagsService {
  constructor(private prisma: PrismaService) {}

  async findAll(userId: string) {
    const tags = await this.prisma.tag.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    return tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      color: tag.color,
      createdAt: tag.createdAt.toISOString(),
    }));
  }

  async create(userId: string, createTagDto: CreateTagDto) {
    const tag = await this.prisma.tag.create({
      data: {
        name: createTagDto.name,
        color: createTagDto.color || '#3B82F6', // Default blue color
        user: {
          connect: { id: userId },
        },
      },
    });

    return {
      id: tag.id,
      name: tag.name,
      color: tag.color,
      createdAt: tag.createdAt.toISOString(),
    };
  }

  async update(id: string, userId: string, updateTagDto: UpdateTagDto) {
    // Verify ownership; a soft-deleted tag is treated as not found.
    const tag = await this.prisma.tag.findUnique({
      where: { id },
    });

    if (!tag || tag.userId !== userId || tag.deletedAt !== null) {
      throw new NotFoundException(`Tag with ID ${id} not found`);
    }

    // Build update data
    const updateData: Prisma.TagUpdateInput = {};

    if (updateTagDto.name !== undefined) {
      updateData.name = updateTagDto.name;
    }
    if (updateTagDto.color !== undefined) {
      updateData.color = updateTagDto.color;
    }

    // Update tag
    const updatedTag = await this.prisma.tag.update({
      where: { id },
      data: updateData,
    });

    return {
      id: updatedTag.id,
      name: updatedTag.name,
      color: updatedTag.color,
      createdAt: updatedTag.createdAt.toISOString(),
    };
  }

  async delete(id: string, userId: string): Promise<void> {
    // Verify ownership; deleting an already-deleted tag is not found (idempotent-ish 404).
    const tag = await this.prisma.tag.findUnique({
      where: { id },
    });

    if (!tag || tag.userId !== userId || tag.deletedAt !== null) {
      throw new NotFoundException(`Tag with ID ${id} not found`);
    }

    // Soft-delete: archive the row, keep user content recoverable (convention 13 / ADR-09).
    // Position/transaction `tags String[]` entries keep the id; reads resolve tags via
    // GET /tags so a deleted tag simply stops rendering.
    await this.prisma.tag.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }
}
