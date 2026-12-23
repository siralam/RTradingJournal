import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle, seconds } from '@nestjs/throttler';
import { BrokerProvider } from '@prisma/client';
import { AllowApiToken } from '../api-tokens/decorators/allow-api-token.decorator';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { BrokerApproveService } from './broker-approve.service';
import { BrokerSyncService } from './broker-sync.service';
import {
  ApproveBrokerPendingItemsResponseDto,
  BrokerPendingItemIdsDto,
  BrokerPendingItemResponseDto,
  BrokerSyncRunResponseDto,
  DismissBrokerPendingItemsResponseDto,
  ListBrokerPendingItemsQueryDto,
  ListBrokerSyncRunsQueryDto,
  PaginatedBrokerPendingItemsDto,
  PaginatedBrokerSyncRunsDto,
  TriggerBrokerSyncDto,
  UpdateBrokerPendingItemDto,
} from './dto';

@ApiTags('broker-sync')
@Controller('broker-sync')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class BrokerSyncController {
  constructor(
    private readonly syncService: BrokerSyncService,
    private readonly approveService: BrokerApproveService,
  ) {}

  @Post('ibkr/sync')
  @AllowApiToken('broker:sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(UserThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 3 },
    sustained: { ttl: seconds(15 * 60), limit: 15 },
  })
  @ApiOperation({ summary: 'Trigger an IBKR Flex manual or bulk period sync' })
  @ApiResponse({ status: 202, type: BrokerSyncRunResponseDto })
  @ApiResponse({ status: 404, description: 'CONNECTION_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'SYNC_ALREADY_RUNNING' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  @ApiResponse({ status: 503, description: 'BROKER_SYNC_NOT_CONFIGURED' })
  async triggerSync(
    @Request() req: AuthenticatedRequest,
    @Body() dto: TriggerBrokerSyncDto,
  ): Promise<BrokerSyncRunResponseDto> {
    return this.syncService.triggerSync(req.user.id, BrokerProvider.IBKR, dto);
  }

  @Post('futu/sync')
  @AllowApiToken('broker:sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(UserThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 3 },
    sustained: { ttl: seconds(15 * 60), limit: 15 },
  })
  @ApiOperation({
    summary: 'Trigger a Futu (HK) manual or bulk period sync',
  })
  @ApiResponse({ status: 202, type: BrokerSyncRunResponseDto })
  @ApiResponse({ status: 404, description: 'CONNECTION_NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'SYNC_ALREADY_RUNNING' })
  @ApiResponse({ status: 429, description: 'Rate limit exceeded' })
  @ApiResponse({ status: 503, description: 'BROKER_SYNC_NOT_CONFIGURED' })
  async triggerFutuSync(
    @Request() req: AuthenticatedRequest,
    @Body() dto: TriggerBrokerSyncDto,
  ): Promise<BrokerSyncRunResponseDto> {
    return this.syncService.triggerSync(req.user.id, BrokerProvider.FUTU, dto);
  }

  @Get('runs')
  @AllowApiToken('broker:sync')
  @ApiOperation({ summary: 'List broker sync runs for the current user' })
  @ApiResponse({ status: 200, type: PaginatedBrokerSyncRunsDto })
  async listRuns(
    @Request() req: AuthenticatedRequest,
    @Query() query: ListBrokerSyncRunsQueryDto,
  ): Promise<PaginatedBrokerSyncRunsDto> {
    return this.syncService.listSyncRuns(req.user.id, query);
  }

  @Get('pending')
  @AllowApiToken('broker:sync')
  @ApiOperation({ summary: 'List staged broker inbox items' })
  @ApiResponse({ status: 200, type: PaginatedBrokerPendingItemsDto })
  async listPending(
    @Request() req: AuthenticatedRequest,
    @Query() query: ListBrokerPendingItemsQueryDto,
  ): Promise<PaginatedBrokerPendingItemsDto> {
    return this.syncService.listPendingItems(req.user.id, query);
  }

  @Patch('pending/:id')
  @AllowApiToken('broker:sync')
  @ApiOperation({ summary: 'Edit and re-validate a staged broker inbox item' })
  @ApiResponse({ status: 200, type: BrokerPendingItemResponseDto })
  @ApiResponse({ status: 404, description: 'Pending item not found' })
  @ApiResponse({ status: 409, description: 'ITEM_NOT_PENDING' })
  async updatePending(
    @Request() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBrokerPendingItemDto,
  ): Promise<BrokerPendingItemResponseDto> {
    return this.syncService.updatePendingItem(req.user.id, id, dto);
  }

  @Post('pending/approve')
  @AllowApiToken('broker:sync')
  @HttpCode(HttpStatus.OK)
  @UseGuards(UserThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 10 },
    sustained: { ttl: seconds(15 * 60), limit: 60 },
  })
  @ApiOperation({ summary: 'Approve one or more valid staged broker items' })
  @ApiResponse({ status: 200, type: ApproveBrokerPendingItemsResponseDto })
  @ApiResponse({ status: 400, description: 'ITEM_VALIDATION_FAILED' })
  @ApiResponse({ status: 404, description: 'Pending item not found' })
  @ApiResponse({
    status: 409,
    description: 'ITEM_NOT_PENDING or TARGET_POSITION_GONE',
  })
  async approvePending(
    @Request() req: AuthenticatedRequest,
    @Body() dto: BrokerPendingItemIdsDto,
  ): Promise<ApproveBrokerPendingItemsResponseDto> {
    return this.approveService.approvePendingItems(req.user.id, dto.ids);
  }

  @Post('pending/dismiss')
  @AllowApiToken('broker:sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dismiss one or more staged broker items' })
  @ApiResponse({ status: 200, type: DismissBrokerPendingItemsResponseDto })
  @ApiResponse({ status: 404, description: 'Pending item not found' })
  async dismissPending(
    @Request() req: AuthenticatedRequest,
    @Body() dto: BrokerPendingItemIdsDto,
  ): Promise<DismissBrokerPendingItemsResponseDto> {
    return this.syncService.dismissPendingItems(req.user.id, dto.ids);
  }

  @Post('pending/:id/restore')
  @AllowApiToken('broker:sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore a dismissed broker item back to pending' })
  @ApiResponse({ status: 200, type: BrokerPendingItemResponseDto })
  @ApiResponse({ status: 404, description: 'Pending item not found' })
  @ApiResponse({ status: 409, description: 'ITEM_NOT_PENDING' })
  async restorePending(
    @Request() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<BrokerPendingItemResponseDto> {
    return this.syncService.restorePendingItem(req.user.id, id);
  }
}
