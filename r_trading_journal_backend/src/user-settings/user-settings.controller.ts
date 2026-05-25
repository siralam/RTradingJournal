import { Controller, Get, Put, Body, UseGuards, Request } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { UserSettingsService } from './user-settings.service';
import { UpdateUserSettingsDto, UserSettingsResponseDto } from './dto';

@ApiTags('user-settings')
@Controller('user/settings')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class UserSettingsController {
  constructor(private readonly userSettingsService: UserSettingsService) {}

  @Get()
  @ApiOperation({
    summary: 'Get user settings',
    description:
      'Retrieve settings for authenticated user. Creates default settings if none exist.',
  })
  @ApiResponse({
    status: 200,
    description: 'Settings retrieved successfully',
    type: UserSettingsResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async getSettings(
    @Request() req: AuthenticatedRequest,
  ): Promise<UserSettingsResponseDto> {
    return this.userSettingsService.getSettings(req.user.id, req.user.email);
  }

  @Put()
  @ApiOperation({
    summary: 'Update user settings',
    description:
      'Update settings for authenticated user. Creates settings if none exist.',
  })
  @ApiResponse({
    status: 200,
    description: 'Settings updated successfully',
    type: UserSettingsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Bad request - Invalid input',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing token',
  })
  async updateSettings(
    @Request() req: AuthenticatedRequest,
    @Body() updateDto: UpdateUserSettingsDto,
  ): Promise<UserSettingsResponseDto> {
    return this.userSettingsService.updateSettings(
      req.user.id,
      req.user.email,
      updateDto,
    );
  }
}
