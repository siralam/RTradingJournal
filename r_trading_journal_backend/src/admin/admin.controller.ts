import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { RolesService } from './roles.service';
import { AdminUsersService } from './admin-users.service';
import { AdminAiUsageService } from './admin-ai-usage.service';
import { AdminAnnouncementsService } from './admin-announcements.service';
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
  ) {}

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
}
