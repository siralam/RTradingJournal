/** One daily USD price point, value as a plain decimal string (decimal contract). */
export interface DailyCryptoPoint {
  /** ISO yyyy-mm-dd (UTC). */
  date: string;
  /** Consolidated USD price as a non-exponent decimal string. */
  priceUsd: string;
}

export function unixToIsoDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().split('T')[0];
}
