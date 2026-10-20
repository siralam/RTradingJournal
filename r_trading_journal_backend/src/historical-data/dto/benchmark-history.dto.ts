import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsIn, IsString } from 'class-validator';
import { SUPPORTED_BENCHMARKS } from '../../common/benchmarks';
import type { SupportedBenchmark } from '../../common/benchmarks';

/**
 * Query-string contract for `GET /market/benchmark-history`. Validation runs
 * through the global ValidationPipe (whitelist + forbidNonWhitelisted +
 * transform). `from` / `to` are shape-checked here; strict calendar
 * validation + range rules live in `BenchmarkHistoryService.resolveRange`
 * (mirrors `GET /portfolio/nav/history` semantics).
 */
export class BenchmarkHistoryQueryDto {
  @ApiProperty({
    description:
      'Comma-separated benchmark symbols from the supported whitelist ' +
      '(case-insensitive). Duplicates are collapsed.',
    example: 'SPY,QQQ,BTC',
    enum: SUPPORTED_BENCHMARKS,
    isArray: true,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => s.length > 0)
      : value,
  )
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(SUPPORTED_BENCHMARKS, { each: true })
  symbols: SupportedBenchmark[];

  @ApiProperty({
    description: 'Inclusive start day, YYYY-MM-DD (UTC calendar day).',
    example: '2026-01-01',
  })
  @IsString()
  from: string;

  @ApiProperty({
    description:
      'Inclusive end day, YYYY-MM-DD (UTC calendar day). Must not be in the future.',
    example: '2026-06-11',
  })
  @IsString()
  to: string;
}

/**
 * One daily close. `close` is a decimal string (project decimal contract) in
 * the benchmark's own quote currency — the consumer renders unit-less %
 * returns, so the currency is irrelevant to the comparison (see benchmark-price.service.ts). Stock
 * closes are split-adjusted onto the price basis effective at the requested
 * `to` day; crypto closes are raw (no splits).
 *
 * When the window ends today, the final point of a series with settled history
 * is the **live** intraday price (Redis cache), so the chart's benchmark lines
 * track the live portfolio line — see `BenchmarkHistoryService`.
 */
export class BenchmarkHistoryPointDto {
  @ApiProperty({ description: 'UTC calendar day.', example: '2026-01-02' })
  date: string;

  @ApiProperty({ type: String, example: '475.25' })
  close: string;
}

export class BenchmarkHistorySeriesDto {
  @ApiProperty({ enum: SUPPORTED_BENCHMARKS, example: 'SPY' })
  symbol: SupportedBenchmark;

  @ApiProperty({
    description:
      'Daily closes ascending by date. Days with no stored close (weekend, ' +
      'holiday, backfill gap) are simply absent — never fabricated. When the ' +
      'window ends today, a series with settled history carries a live ' +
      'intraday close as its final point.',
    type: [BenchmarkHistoryPointDto],
  })
  points: BenchmarkHistoryPointDto[];
}

export class BenchmarkHistoryResponseDto {
  @ApiProperty({
    description: 'One series per requested symbol, in request order.',
    type: [BenchmarkHistorySeriesDto],
  })
  series: BenchmarkHistorySeriesDto[];
}
