export * from './numberDisplay';

// Re-export display helpers so existing call sites keep working.
export { formatDecimal, formatCurrency, formatPercent } from '../decimal';
