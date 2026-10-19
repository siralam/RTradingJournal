import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { RolesService } from './roles.service';
import { AdminUsersService } from './admin-users.service';
import { AdminAiUsageService } from './admin-ai-usage.service';
import { AdminAnnouncementsService } from './admin-announcements.service';
import { AdminSupportService } from './admin-support.service';
import { AdminRoadmapService } from './admin-roadmap.service';
import { AdminDataHealthService } from './admin-data-health.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { AssignRoleDto } from './dto/assign-role.dto';
import { RoleResponseDto } from './dto/role-response.dto';
import { AdminUserResponseDto } from './dto/admin-user-response.dto';
import { AdminUsersQueryDto } from './dto/admin-users-query.dto';
import { PaginatedAdminUsersDto } from './dto/admin-user-list.dto';
import { AdminUserDetailDto } from './dto/admin-user-detail.dto';
import { EntitlementCatalogEntryDto } from './dto/entitlement-catalog.dto';
import {
  AdminAiUsageQueryDto,
  AdminAiUsageResponseDto,
} from './dto/admin-ai-usage.dto';
import {
  AnnouncementResultDto,
  CreateAnnouncementDto,
} from './dto/create-announcement.dto';
import {
  AdminSupportRequestDetailDto,
  AdminSupportRequestsQueryDto,
  PaginatedAdminSupportRequestsDto,
} from './dto/admin-support-requests.dto';
import {
  AdminRoadmapItemDto,
  CreateRoadmapItemDto,
  ReorderRoadmapDto,
  UpdateRoadmapItemDto,
} from './dto/roadmap.dto';
import {
  AdminUnreconciledClosesQueryDto,
  AdminUnreconciledClosesResponseDto,
} from './dto/admin-data-health.dto';

/**
 * Admin-only user inspection + role management (DECISIONS.md ADR-44). Guarded
 * by JwtAuthGuard + AdminGuard (`access.admin` entitlement — non-admins get
 * 404). Backs the `/admin` web panel.
 */
@ApiTags('admin')
@Controller('admin')
@UseGuards(JwtAuthGuard, AdminGuard)
@ApiBearerAuth('JWT-auth')
export class AdminController {
  constructor(
    private readonly roles: RolesService,
    private readonly adminUsers: AdminUsersService,
    private readonly adminAiUsage: AdminAiUsageService,
    private readonly announcements: AdminAnnouncementsService,
    private readonly support: AdminSupportService,
    private readonly roadmap: AdminRoadmapService,
    private readonly dataHealth: AdminDataHealthService,
  ) {}

  @Get('support-requests')
  @ApiOperation({
    summary: 'Help & Feedback submissions, newest first (ADR-73)',
    description:
      'Read-only triage. There is no status to set and no reply to send: ' +
      'the submitter has no view in which either would appear, so replies go ' +
      'out of band by email.',
  })
  listSupportRequests(
    @Query() query: AdminSupportRequestsQueryDto,
  ): Promise<PaginatedAdminSupportRequestsDto> {
    return this.support.listRequests(query);
  }

  @Get('support-requests/:id')
  @ApiOperation({ summary: 'One submission, including its full message' })
  getSupportRequest(
    @Param('id') id: string,
  ): Promise<AdminSupportRequestDetailDto> {
    return this.support.getRequest(id);
  }

  @Get('support-requests/:id/attachment')
  @ApiOperation({
    summary: 'The submission’s screenshot bytes',
    description:
      'Proxied through the API rather than presigned, because the admin ' +
      'console’s CSP cannot name the bucket’s origin — it is runtime config, ' +
      'while the policy is baked at image build (ADR-74). Returns 404 when ' +
      'there is nothing readable (no screenshot, or one whose upload failed).',
  })
  @ApiResponse({
    status: 200,
    description: 'The image bytes.',
    content: {
      'image/png': { schema: { type: 'string', format: 'binary' } },
      'image/jpeg': { schema: { type: 'string', format: 'binary' } },
      'image/webp': { schema: { type: 'string', format: 'binary' } },
    },
  })
  async getSupportRequestAttachment(
    @Param('id') id: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const attachment = await this.support.getAttachment(id);
    await reply
      .header('Content-Type', attachment.contentType)
      // `attachment` rather than `inline`: magic-byte sniffing is a prefix
      // check, so a stored object can be a polyglot. The console renders it
      // from a blob URL, which this does not affect.
      .header(
        'Content-Disposition',
        `attachment; filename="${attachment.filename}"`,
      )
      // Never let an intermediary or the browser retain user-submitted
      // content fetched under an admin's credentials.
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(attachment.body);
  }

  @Get('entitlement-catalog')
  @ApiOperation({
    summary:
      'The code-side entitlement catalog (keys, types, compose rules, floors) — drives the role editor',
  })
  getEntitlementCatalog(): EntitlementCatalogEntryDto[] {
    return this.roles.getEntitlementCatalog();
  }

  @Get('roles')
  @ApiOperation({ summary: 'List all roles + their entitlements' })
  listRoles(): Promise<RoleResponseDto[]> {
    return this.roles.listRoles();
  }

  @Post('roles')
  @ApiOperation({
    summary: 'Create a role (entitlements validated vs catalog)',
  })
  createRole(@Body() dto: CreateRoleDto): Promise<RoleResponseDto> {
    return this.roles.createRole(dto);
  }

  @Put('roles/:id')
  @ApiOperation({
    summary:
      'Replace a role’s label + entitlements (PUT-replace; name immutable)',
  })
  updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
  ): Promise<RoleResponseDto> {
    return this.roles.updateRole(id, dto);
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a role (the admin role cannot be deleted)' })
  async deleteRole(@Param('id') id: string): Promise<void> {
    await this.roles.deleteRole(id);
  }

  @Get('users')
  @ApiOperation({
    summary: 'Paginated user list (search = email/name substring)',
  })
  listUsers(
    @Query() query: AdminUsersQueryDto,
  ): Promise<PaginatedAdminUsersDto> {
    return this.adminUsers.listUsers(query);
  }

  @Get('users/:userId')
  @ApiOperation({
    summary: 'Per-user detail: account, providers, roles, trial, AI usage',
  })
  getUserDetail(@Param('userId') id: string): Promise<AdminUserDetailDto> {
    return this.adminUsers.getUserDetail(id);
  }

  @Get('ai-usage')
  @ApiOperation({
    summary:
      'AI spend report for a UTC month: per-user rows + month total (caps only for the current month)',
  })
  getAiUsage(
    @Query() query: AdminAiUsageQueryDto,
  ): Promise<AdminAiUsageResponseDto> {
    return this.adminAiUsage.getMonthUsage(query);
  }

  @Get('data-health/unreconciled-closes')
  @ApiOperation({
    summary:
      'Provisional stock closes the provider never replaced with a settled bar within the threshold (ADR-76)',
  })
  @ApiResponse({ status: 200, type: AdminUnreconciledClosesResponseDto })
  getUnreconciledCloses(
    @Query() query: AdminUnreconciledClosesQueryDto,
  ): Promise<AdminUnreconciledClosesResponseDto> {
    return this.dataHealth.getUnreconciledCloses(query);
  }

  @Post('users/:userId/unlock')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Clear a login lockout (lockedUntil + failed-attempt counter)',
  })
  async unlockUser(@Param('userId') id: string): Promise<void> {
    await this.adminUsers.unlockUser(id);
  }

  @Post('users/:userId/sign-out-sessions')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Force-sign-out ALL of a user’s sessions (JWT watermark + trusted-device revoke)',
  })
  async signOutSessions(@Param('userId') id: string): Promise<void> {
    await this.adminUsers.signOutAllSessions(id);
  }

  @Post('users/:userId/reset-ai-usage')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Zero the user’s current-month AI spend (delete the ledger row)',
  })
  async resetAiUsage(@Param('userId') id: string): Promise<void> {
    await this.adminUsers.resetAiUsage(id);
  }

  @Post('announcements')
  @ApiOperation({
    summary:
      'Send an announcement notification to one user or every user (en + optional zh-TW variant)',
  })
  announce(@Body() dto: CreateAnnouncementDto): Promise<AnnouncementResultDto> {
    return this.announcements.announce(dto);
  }

  @Post('users/:userId/roles')
  @ApiOperation({ summary: 'Assign a role to a user (optional expiry)' })
  assignRole(
    @Request() req: AuthenticatedRequest,
    @Param('userId') userId: string,
    @Body() dto: AssignRoleDto,
  ): Promise<AdminUserResponseDto> {
    return this.roles.assignRole(userId, dto, req.user.id);
  }

  @Delete('users/:userId/roles/:roleId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a role from a user' })
  async unassignRole(
    @Param('userId') userId: string,
    @Param('roleId') roleId: string,
  ): Promise<void> {
    await this.roles.unassignRole(userId, roleId);
  }

  // --- Roadmap (DECISIONS.md ADR-75) -------------------------------------
  // The management half. The user-facing read lives on RoadmapController,
  // which is JwtAuthGuard-only — every write belongs HERE, behind AdminGuard.

  @Get('roadmap')
  @ApiOperation({
    summary: 'List every roadmap item, published or not, in timeline order',
  })
  @ApiResponse({ status: 200, type: [AdminRoadmapItemDto] })
  listRoadmap(): Promise<AdminRoadmapItemDto[]> {
    return this.roadmap.list();
  }

  @Post('roadmap')
  @ApiOperation({
    summary: 'Create a roadmap item (appended to the end, draft by default)',
  })
  createRoadmapItem(
    @Body() dto: CreateRoadmapItemDto,
  ): Promise<AdminRoadmapItemDto> {
    return this.roadmap.create(dto);
  }

  @Patch('roadmap/:id')
  @ApiOperation({
    summary:
      'Update a roadmap item. `zhTW` omitted leaves the translation ' +
      'unchanged, an object replaces it, and explicit null clears it',
  })
  @ApiResponse({ status: 200, type: AdminRoadmapItemDto })
  @ApiResponse({ status: 404, description: 'No such item, or already deleted' })
  updateRoadmapItem(
    @Param('id') id: string,
    @Body() dto: UpdateRoadmapItemDto,
  ): Promise<AdminRoadmapItemDto> {
    return this.roadmap.update(id, dto);
  }

  @Delete('roadmap/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Soft-delete a roadmap item' })
  @ApiResponse({ status: 404, description: 'No such item, or already deleted' })
  async deleteRoadmapItem(@Param('id') id: string): Promise<void> {
    await this.roadmap.remove(id);
  }

  @Post('roadmap/reorder')
  @ApiOperation({
    summary:
      'Rewrite the whole ordering. The id set must match the live set ' +
      'exactly; a mismatch is 400 ROADMAP_REORDER_STALE',
  })
  @ApiResponse({ status: 201, type: [AdminRoadmapItemDto] })
  @ApiResponse({
    status: 400,
    description:
      'errorCode ROADMAP_REORDER_STALE — the id set does not match the live ' +
      'set. Refetch the list and reorder again; do not retry this body.',
  })
  reorderRoadmap(
    @Body() dto: ReorderRoadmapDto,
  ): Promise<AdminRoadmapItemDto[]> {
    return this.roadmap.reorder(dto);
  }
}
