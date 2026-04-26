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
      where: { userId },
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
    // Verify ownership
    const tag = await this.prisma.tag.findUnique({
      where: { id },
    });

    if (!tag) {
      throw new NotFoundException(`Tag with ID ${id} not found`);
    }

    if (tag.userId !== userId) {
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
    // Verify ownership
    const tag = await this.prisma.tag.findUnique({
      where: { id },
    });

    if (!tag) {
      throw new NotFoundException(`Tag with ID ${id} not found`);
    }

    if (tag.userId !== userId) {
      throw new NotFoundException(`Tag with ID ${id} not found`);
    }

    // Delete tag
    await this.prisma.tag.delete({
      where: { id },
    });
  }
}
