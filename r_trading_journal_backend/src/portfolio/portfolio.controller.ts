import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtOrApiTokenGuard } from '../api-tokens/guards/jwt-or-api-token.guard';
import { AllowApiToken } from '../api-tokens/decorators/allow-api-token.decorator';
import type { AuthenticatedRequest } from '../common/types/authenticated-request';
import { serializeDecimal } from '../common/decimal';
import { Decimal } from '../common/decimal';
import { PortfolioService } from './portfolio.service';
import { NavHistoryService } from './nav-history.service';
import { NavHistoryResponseDto, PortfolioNavResponseDto } from './dto';

@ApiTags('portfolio')
@Controller('portfolio')
@UseGuards(JwtOrApiTokenGuard)
@ApiBearerAuth('JWT-auth')
export class PortfolioController {
  constructor(
    private readonly portfolioService: PortfolioService,
    private readonly navHistoryService: NavHistoryService,
  ) {}

  @Get('nav')
  @AllowApiToken('portfolio:read')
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
    // Anything that can be unavailable crosses the wire as `null` (not "0") —
    // a genuine gap must never read as a real flat result. Used by the four
    // return rates and by the day-P&L pair.
    const orNull = (d: Decimal | null): string | null =>
      d === null ? null : serializeDecimal(d);
    return {
      nav: serializeDecimal(metrics.nav),
      totalPnl: serializeDecimal(metrics.totalPnl),
      xirr: serializeDecimal(metrics.xirr),
      projectedAnnualReturn: serializeDecimal(metrics.projectedAnnualReturn),
      ytdReturn: orNull(metrics.ytdReturn),
      ytdReturnTwr: orNull(metrics.ytdReturnTwr),
      ytdPnl: serializeDecimal(metrics.ytdPnl),
      pnlSinceInceptionReturn: orNull(metrics.pnlSinceInceptionReturn),
      pnlSinceInceptionReturnTwr: orNull(metrics.pnlSinceInceptionReturnTwr),
      // Day P&L. Both are nullable — a genuine gap must not read as a
      // real flat day, and this pair does NOT inherit `ytdPnl`'s legacy "0".
      dayPnl: orNull(metrics.dayPnl),
      dayPnlReturn: orNull(metrics.dayPnlReturn),
      inceptionDate: metrics.inceptionDate,
      marketExposure: serializeDecimal(metrics.marketExposure),
      exposurePercent: serializeDecimal(metrics.exposurePercent),
      cashBalance: serializeDecimal(metrics.cashBalance),
      // Boolean passthrough — drives the web dashboard first-run takeover.
      hasTransactions: metrics.hasTransactions,
      // FX provenance for the base-currency figures above. Raw facts:
      // when the rates were observed, and whether they came from the
      // last-known-good store rather than a live fetch.
      fxRatesAsOf: metrics.fxRatesAsOf,
      fxRatesStale: metrics.fxRatesStale,
      // Read on every call rather than caching, since the YTD year
      // boundary advances at UTC 00:00 1 Jan and we want the response
      // to reflect that crossing immediately. `getUTCFullYear` is the
      // same boundary the YTD math uses, so the client label always
      // matches the values.
      currentYear: new Date().getUTCFullYear(),
    };
  }

  @Get('nav/history')
  @AllowApiToken('portfolio:read')
  @ApiOperation({
    summary:
      'Historical NAV / P&L equity curve in base currency (one point per day)',
  })
  @ApiQuery({
    name: 'from',
    required: false,
    description:
      'Inclusive start day YYYY-MM-DD. Default: 365 days before `to`.',
  })
  @ApiQuery({
    name: 'to',
    required: false,
    description: 'Inclusive end day YYYY-MM-DD. Default: today (UTC).',
  })
  @ApiQuery({
    name: 'tag',
    required: false,
    description:
      'Optional tag id. When present the series is the TAG BASKET (positions ' +
      'carrying this tag) time-weighted return instead of the whole portfolio: ' +
      '`{ date, nav, pnl }` plus `openedExposureToDate`; `nav` is the basket ' +
      'gross exposure (no cash) and the return is total return (price + FX + ' +
      'journaled income, net of fees). A tag that is not the caller’s → 404.',
  })
  @ApiResponse({
    status: 200,
    description: 'Daily NAV / P&L series',
    type: NavHistoryResponseDto,
  })
  async getNavHistory(
    @Request() req: AuthenticatedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('tag') tag?: string,
  ): Promise<NavHistoryResponseDto> {
    const { fromDate, toDate } = this.navHistoryService.resolveRange(from, to);
    const portfolioId = await this.portfolioService.getDefaultPortfolioId(
      req.user.id,
    );
    // `pending` stays portfolio-wide (informational backfill hint); a basket's
    // dependent keys are a subset, so the hint is at worst over-inclusive.
    const dataPromise =
      tag !== undefined && tag !== ''
        ? this.navHistoryService.getBasketNavHistory(
            req.user.id,
            portfolioId,
            tag,
            fromDate,
            toDate,
          )
        : this.navHistoryService.getNavHistory(portfolioId, fromDate, toDate);
    const [data, pending] = await Promise.all([
      dataPromise,
      this.navHistoryService.getPendingBackfills(portfolioId),
    ]);
    return { data, pending };
  }
}
