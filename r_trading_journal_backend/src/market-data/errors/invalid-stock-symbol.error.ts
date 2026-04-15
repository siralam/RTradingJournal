export class InvalidStockSymbolError extends Error {
  constructor(public readonly ticker: string) {
    super(`No quote data available for stock ticker: ${ticker}`);
    this.name = 'InvalidStockSymbolError';
  }
}
