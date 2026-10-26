/**
 * The read-only data export: `GET /export/transactions` (transactions,
 * cashflows, FX conversions) and `GET /export/performance` (daily NAV, P&L,
 * TWRR), as JSON or CSV. Contracts: API_CONTRACTS.md "Export".
 *
 * Rules:
 * - `ExportService` takes only `(userId, filters)` and checks the filters
 *   itself, so a future API key or MCP caller needs only a new auth guard.
 * - The CSV is written from the same rows as the JSON, never queried twice.
 * - The performance export runs the dashboard chart's own maths from
 *   `@rtj/shared` on the same inputs the chart gets, so its numbers equal the
 *   chart's (`performance-export.ts`).
 * - Per-account rate limit on every route (`EXPORT_THROTTLE`).
 */
import { Module } from '@nestjs/common';
import { PortfolioModule } from '../portfolio/portfolio.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ExportController } from './export.controller';
import { ExportService } from './export.service';

@Module({
  imports: [PrismaModule, PortfolioModule],
  providers: [ExportService],
  controllers: [ExportController],
})
export class ExportModule {}
