import { Controller, Get, Request, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { serializeDecimal } from '../common/decimal';
import { PortfolioService } from './portfolio.service';
import { PortfolioNavResponseDto } from './dto';

@ApiTags('portfolio')
@Controller('portfolio')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) {}

  @Get('nav')
  @ApiOperation({
    summary: 'Get aggregated portfolio metrics in the user’s base currency',
  })
  @ApiResponse({
    status: 200,
    description: 'Portfolio metrics',
    type: PortfolioNavResponseDto,
  })
  async getNav(
    @Request() req: AuthenticatedRequest,
  ): Promise<PortfolioNavResponseDto> {
    const portfolioId = await this.portfolioService.getDefaultPortfolioId(
      req.user.id,
    );
    const metrics =
      await this.portfolioService.getPortfolioMetrics(portfolioId);
    return {
      nav: serializeDecimal(metrics.nav),
      totalPnl: serializeDecimal(metrics.totalPnl),
      xirr: serializeDecimal(metrics.xirr),
      projectedAnnualReturn: serializeDecimal(metrics.projectedAnnualReturn),
      marketExposure: serializeDecimal(metrics.marketExposure),
      cashBalance: serializeDecimal(metrics.cashBalance),
    };
  }
}
