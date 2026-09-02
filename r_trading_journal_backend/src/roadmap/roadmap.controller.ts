import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RoadmapItemDto } from './dto';
import { RoadmapService } from './roadmap.service';

/**
 * The user-facing product roadmap (DECISIONS.md ADR-75).
 *
 * Signed-in read only — this controller has exactly ONE handler and no write
 * path. Every mutation lives on `AdminController`, behind `AdminGuard`; a
 * spec asserts that this handler set stays a single GET so a write can never
 * quietly land on the un-admin-guarded controller.
 *
 * Not "public" in the `/legal` sense: it requires a JWT like every other app
 * endpoint. Content is admin-authored and identical for every user, so there
 * is no per-user filtering here.
 */
@ApiTags('roadmap')
@Controller('roadmap')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class RoadmapController {
  constructor(private readonly roadmap: RoadmapService) {}

  @Get()
  @ApiOperation({
    summary: 'List published roadmap items, nearest first',
    description:
      'Array order IS the timeline order (top = nearest). Both language ' +
      'variants are returned raw; the client picks one and falls back to ' +
      '`en` when the zh-TW variant is null.',
  })
  @ApiResponse({ status: 200, type: [RoadmapItemDto] })
  getRoadmap(): Promise<RoadmapItemDto[]> {
    return this.roadmap.getPublishedItems();
  }
}
