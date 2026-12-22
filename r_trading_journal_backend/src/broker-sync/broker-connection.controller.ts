import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UserThrottlerGuard } from '../common/guards/user-throttler.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { BrokerConnectionService } from './broker-connection.service';
import {
  BrokerConnectionResponseDto,
  TestIbkrConnectionDto,
  TestIbkrConnectionResponseDto,
  UpsertIbkrConnectionDto,
} from './dto';

@ApiTags('broker-sync')
@Controller('broker-sync/connections/ibkr')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class BrokerConnectionController {
  constructor(private readonly connections: BrokerConnectionService) {}

  @Get()
  @ApiOperation({ summary: 'Get masked IBKR Flex connection status' })
  @ApiResponse({ status: 200, type: BrokerConnectionResponseDto })
  @ApiResponse({ status: 503, description: 'BROKER_SYNC_NOT_CONFIGURED' })
  async getConnection(
    @Request() req: AuthenticatedRequest,
  ): Promise<BrokerConnectionResponseDto> {
    return this.connections.getConnectionStatus(req.user.id);
  }

  @Put()
  @ApiOperation({ summary: 'Create or update the IBKR Flex connection' })
  @ApiResponse({ status: 200, type: BrokerConnectionResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid input or timezone' })
  @ApiResponse({ status: 503, description: 'BROKER_SYNC_NOT_CONFIGURED' })
  async upsertConnection(
    @Request() req: AuthenticatedRequest,
    @Body() dto: UpsertIbkrConnectionDto,
  ): Promise<BrokerConnectionResponseDto> {
    return this.connections.upsertIbkrConnection(req.user.id, dto);
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  @UseGuards(UserThrottlerGuard)
  @Throttle({
    short: { ttl: seconds(60), limit: 3 },
    sustained: { ttl: seconds(15 * 60), limit: 15 },
  })
  @ApiOperation({ summary: 'Test IBKR Flex credentials without saving' })
  @ApiResponse({ status: 200, type: TestIbkrConnectionResponseDto })
  @ApiResponse({
    status: 422,
    description: 'TOKEN_EXPIRED or INVALID_QUERY_ID',
  })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  @ApiResponse({
    status: 503,
    description: 'BROKER_SYNC_NOT_CONFIGURED or upstream failure',
  })
  async testConnection(
    @Request() req: AuthenticatedRequest,
    @Body() dto: TestIbkrConnectionDto,
  ): Promise<TestIbkrConnectionResponseDto> {
    return this.connections.testIbkrConnection(req.user.id, dto);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Disconnect and delete the IBKR Flex connection' })
  @ApiResponse({ status: 204 })
  @ApiResponse({ status: 404, description: 'CONNECTION_NOT_FOUND' })
  @ApiResponse({ status: 503, description: 'BROKER_SYNC_NOT_CONFIGURED' })
  async deleteConnection(@Request() req: AuthenticatedRequest): Promise<void> {
    return this.connections.deleteIbkrConnection(req.user.id);
  }
}
