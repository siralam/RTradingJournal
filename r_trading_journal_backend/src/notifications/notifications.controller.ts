import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import {
  NotificationsService,
  NOTIFICATIONS_LIMIT,
} from './notifications.service';
import { CreateNotificationDto } from './dto/create-notification.dto';

@ApiTags('notifications')
@Controller('notifications')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly configService: ConfigService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Get notifications',
    description: `Retrieve the latest ${NOTIFICATIONS_LIMIT} notifications for the authenticated user, newest first`,
  })
  @ApiResponse({
    status: 200,
    description: 'Notifications retrieved successfully',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '507f1f77bcf86cd799439011' },
          title: {
            type: 'string',
            nullable: true,
            example: 'Import finished',
          },
          body: { type: 'string', example: '124 transactions added' },
          url: { type: 'string', nullable: true, example: '/transactions' },
          isRead: { type: 'boolean', example: false },
          createdAt: { type: 'string', example: '2026-06-12T00:00:00.000Z' },
        },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async findAll(@Request() req: AuthenticatedRequest) {
    return this.notificationsService.findAll(req.user.id);
  }

  @Post()
  @ApiOperation({
    summary: 'Create a notification for yourself (DEV ONLY)',
    description:
      'Development-only endpoint backing the Developer Tools "fire a notification" widget. ' +
      'Creates a notification addressed to the authenticated user. Returns 404 in production — ' +
      'real producers call NotificationsService.createForUser internally (ADR-40).',
  })
  @ApiResponse({
    status: 201,
    description: 'Notification created',
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - Invalid input',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  @ApiResponse({
    status: 404,
    description: 'Not available in production',
  })
  async create(
    @Request() req: AuthenticatedRequest,
    @Body() createNotificationDto: CreateNotificationDto,
  ) {
    // Mirrors the DebugAdminService convention: anything other than explicit
    // production counts as development. 404 (not 403) so the endpoint is
    // indistinguishable from non-existent in production.
    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    if (nodeEnv === 'production') {
      throw new NotFoundException();
    }
    return this.notificationsService.createForUser(
      req.user.id,
      createNotificationDto,
    );
  }

  @Post('mark-all-read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Mark all notifications as read',
    description:
      'Mark every unread notification of the authenticated user as read. Called when the notification popup is opened.',
  })
  @ApiResponse({
    status: 204,
    description: 'All notifications marked as read',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async markAllRead(@Request() req: AuthenticatedRequest): Promise<void> {
    return this.notificationsService.markAllRead(req.user.id);
  }
}
