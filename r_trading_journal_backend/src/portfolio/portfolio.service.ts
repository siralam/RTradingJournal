import { Injectable } from '@nestjs/common';

/**
 * PortfolioService — orchestrator for cross-entity aggregation.
 *
 * Owns the read path that combines transactions, cashflows, position records,
 * market data (prices), FX rates, and user settings into enriched positions
 * and portfolio metrics.
 *
 * Step 1: skeleton only. Implementation lands in Step 3.
 */
@Injectable()
export class PortfolioService {}
