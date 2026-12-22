import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { AllowApiToken } from '../api-tokens/decorators/allow-api-token.decorator';
import { BenchmarkHistoryService } from './benchmark-history.service';
import {
  BenchmarkHistoryQueryDto,
  BenchmarkHistoryResponseDto,
} from './dto/benchmark-history.dto';

/**
 * Lives in `historical-data/` (not `market-data/`) because the read is over
 * the backfill-owned fact tables and `HistoricalDataModule` already imports
 * `MarketDataModule` — hosting it on the market controller would invert that
 * dependency into a cycle. The `/market` URL prefix is kept so the API
 * surface stays grouped with the other market reads.
 */
@ApiTags('market-data')
@Controller('market')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class BenchmarkHistoryController {
  constructor(
    private readonly benchmarkHistoryService: BenchmarkHistoryService,
  ) {}

  @Get('benchmark-history')
  @AllowApiToken('market:read')
  @ApiOperation({
    summary:
      'Daily benchmark close series from the backfilled history store ' +
      '(split-adjusted onto the `to`-day basis for stocks; raw USD for crypto)',
  })
  @ApiResponse({
    status: 200,
    description: 'One close series per requested symbol, in request order.',
    type: BenchmarkHistoryResponseDto,
  })
  async getBenchmarkHistory(
    @Query() query: BenchmarkHistoryQueryDto,
  ): Promise<BenchmarkHistoryResponseDto> {
    const { fromDay, toDay } = this.benchmarkHistoryService.resolveRange(
      query.from,
      query.to,
    );
    const series = await this.benchmarkHistoryService.getSeries(
      query.symbols,
      fromDay,
      toDay,
    );
    return { series };
  }
}
