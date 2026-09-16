import { BasketHistory, NavHistory, PortfolioMetrics } from '../../types';
import { apiClient } from './client';
import {
  WireNavHistory,
  WirePortfolioMetrics,
  parseNavHistory,
  parseBasketHistory,
  parsePortfolioMetrics,
} from './parsers';

/**
 * Aggregated portfolio metrics in the user's base currency. Matches
 * `PortfolioNavResponseDto` on the backend.
 */
export async function getPortfolioMetrics(): Promise<PortfolioMetrics> {
  const raw = await apiClient<WirePortfolioMetrics>('/portfolio/nav');
  return parsePortfolioMetrics(raw);
}

/**
 * Daily equity curve (NAV + cumulative NAV-identity P&L) of the whole
 * portfolio in base currency, inclusive UTC days `[from, to]`. Matches
 * `NavHistoryResponseDto`.
 */
export async function getNavHistory(
  from: string,
  to: string,
): Promise<NavHistory> {
  const raw = await apiClient<WireNavHistory>('/portfolio/nav/history', {
    params: { from, to },
  });
  return parseNavHistory(raw);
}

/**
 * The same endpoint for one tag's BASKET (ADR-46): `nav` is the basket's gross
 * exposure (no cash), `pnl` its total-return P&L, plus `openedExposureToDate`
 * for the daily return base.
 */
export async function getBasketHistory(
  from: string,
  to: string,
  tag: string,
): Promise<BasketHistory> {
  const raw = await apiClient<WireNavHistory>('/portfolio/nav/history', {
    params: { from, to, tag },
  });
  return parseBasketHistory(raw);
}
