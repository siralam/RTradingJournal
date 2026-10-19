import { Decimal } from './decimal';

function D(value: number | string): Decimal {
  return new Decimal(value);
}

// Helper to generate random dates within the past year
function randomDate(start: Date, end: Date): Date {
  return new Date(
    start.getTime() + Math.random() * (end.getTime() - start.getTime()),
  );
}

// Helper to generate random number in range
function randomInRange(min: number, max: number): number {
  return Math.random() * (max - min) + min;
}

// Generate mock transactions
export function generateMockTransactions(
  count: number,
): Record<string, unknown>[] {
  const stockTickers = [
    'AAPL',
    'GOOGL',
    'MSFT',
    'AMZN',
    'TSLA',
    'META',
    'NVDA',
    'SPY',
    'QQQ',
    'VOO',
  ];
  const cryptoTickers = ['BTC', 'ETH', 'SOL', 'ADA', 'DOT'];
  const types: ('BUY' | 'SELL' | 'DIVIDEND' | 'OTHERS')[] = [
    'BUY',
    'SELL',
    'DIVIDEND',
    'OTHERS',
  ];
  const transactions: Record<string, unknown>[] = [];

  const endDate = new Date();
  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - 1);

  for (let i = 0; i < count; i++) {
    const type = types[Math.floor(Math.random() * types.length)];
    const isStock = Math.random() > 0.3; // 70% stocks, 30% crypto
    const ticker = isStock
      ? stockTickers[Math.floor(Math.random() * stockTickers.length)]
      : cryptoTickers[Math.floor(Math.random() * cryptoTickers.length)];
    const assetType = isStock ? 'STOCK' : 'CRYPTO';
    const date = randomDate(startDate, endDate);

    let transaction: Record<string, unknown>;

    if (type === 'BUY' || type === 'SELL') {
      transaction = {
        date: date.toISOString(),
        type,
        ticker,
        assetType,
        quantity: D(randomInRange(1, 100).toFixed(isStock ? 2 : 8)),
        price: D(
          randomInRange(isStock ? 50 : 1000, isStock ? 500 : 50000).toFixed(2),
        ),
        fees: D(randomInRange(0, 10).toFixed(2)),
        amount: D(0), // Will be calculated
        tags: [],
        remarks:
          Math.random() > 0.7
            ? `Mock ${type.toLowerCase()} transaction`
            : undefined,
      };
    } else if (type === 'DIVIDEND') {
      transaction = {
        date: date.toISOString(),
        type,
        ticker,
        assetType,
        amount: D(randomInRange(10, 500).toFixed(2)),
        fees: D(0),
        tags: [],
        remarks: Math.random() > 0.7 ? 'Mock dividend payment' : undefined,
      };
    } else {
      // OTHERS
      transaction = {
        date: date.toISOString(),
        type,
        ticker,
        assetType,
        amount: D(randomInRange(-1000, 1000).toFixed(2)),
        fees: D(0),
        tags: [],
        remarks: Math.random() > 0.7 ? 'Mock other transaction' : undefined,
      };
    }

    transactions.push(transaction);
  }

  // Sort by date descending
  return transactions.sort(
    (a, b) =>
      new Date(b.date as string).getTime() -
      new Date(a.date as string).getTime(),
  );
}

// Generate mock cashflows
export function generateMockCashflows(
  count: number,
): Record<string, unknown>[] {
  const types: ('DEPOSIT' | 'WITHDRAWAL')[] = ['DEPOSIT', 'WITHDRAWAL'];
  const cashflows: Record<string, unknown>[] = [];

  const endDate = new Date();
  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - 1);

  for (let i = 0; i < count; i++) {
    const type = types[Math.floor(Math.random() * types.length)];
    const date = randomDate(startDate, endDate);

    cashflows.push({
      date: date.toISOString(),
      type,
      amount: D(randomInRange(100, 10000).toFixed(2)),
      remarks:
        Math.random() > 0.5
          ? `Mock ${type.toLowerCase()} #${i + 1}`
          : undefined,
      tags: [],
    });
  }

  // Sort by date descending
  return cashflows.sort(
    (a, b) =>
      new Date(b.date as string).getTime() -
      new Date(a.date as string).getTime(),
  );
}

// Generate mock FX conversions
export function generateMockFXConversions(
  count: number,
): Record<string, unknown>[] {
  const currencies = [
    'USD',
    'EUR',
    'GBP',
    'JPY',
    'CAD',
    'AUD',
    'CHF',
    'CNY',
    'HKD',
  ];
  const fxConversions: Record<string, unknown>[] = [];

  const endDate = new Date();
  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - 1);

  for (let i = 0; i < count; i++) {
    const date = randomDate(startDate, endDate);
    const fromCurrency =
      currencies[Math.floor(Math.random() * currencies.length)];
    let toCurrency = currencies[Math.floor(Math.random() * currencies.length)];

    // Ensure different currencies
    while (toCurrency === fromCurrency) {
      toCurrency = currencies[Math.floor(Math.random() * currencies.length)];
    }

    const fromAmount = parseFloat(randomInRange(100, 10000).toFixed(2));
    const exchangeRate = parseFloat(randomInRange(0.5, 2).toFixed(4));
    const toAmount = parseFloat((fromAmount * exchangeRate).toFixed(2));

    fxConversions.push({
      date: date.toISOString(),
      fromCurrency,
      fromAmount: D(fromAmount),
      toCurrency,
      toAmount: D(toAmount),
      transactionCostCurrency: fromCurrency,
      transactionCost: D(randomInRange(0, 50).toFixed(2)),
      remarks: Math.random() > 0.5 ? `Mock FX conversion #${i + 1}` : undefined,
      tags: [],
    });
  }

  // Sort by date descending
  return fxConversions.sort(
    (a, b) =>
      new Date(b.date as string).getTime() -
      new Date(a.date as string).getTime(),
  );
}

// Batch add function for transactions
export async function batchAddMockTransactions(
  count: number,
  addTransactionFn: (txn: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  const mockTransactions = generateMockTransactions(count);
  console.log(`Adding ${count} mock transactions...`);

  for (let i = 0; i < mockTransactions.length; i++) {
    try {
      await addTransactionFn(mockTransactions[i]);
      if ((i + 1) % 10 === 0) {
        console.log(`Added ${i + 1}/${count} transactions`);
      }
    } catch (error) {
      console.error(`Error adding transaction ${i + 1}:`, error);
    }
  }

  console.log('Finished adding mock transactions');
}

// Batch add function for cashflows
export async function batchAddMockCashflows(
  count: number,
  addCashflowFn: (cf: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  const mockCashflows = generateMockCashflows(count);
  console.log(`Adding ${count} mock cashflows...`);

  for (let i = 0; i < mockCashflows.length; i++) {
    try {
      await addCashflowFn(mockCashflows[i]);
      if ((i + 1) % 10 === 0) {
        console.log(`Added ${i + 1}/${count} cashflows`);
      }
    } catch (error) {
      console.error(`Error adding cashflow ${i + 1}:`, error);
    }
  }

  console.log('Finished adding mock cashflows');
}

// Batch add function for FX conversions
export async function batchAddMockFXConversions(
  count: number,
  addFXConversionFn: (fx: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  const mockFXConversions = generateMockFXConversions(count);
  console.log(`Adding ${count} mock FX conversions...`);

  for (let i = 0; i < mockFXConversions.length; i++) {
    try {
      await addFXConversionFn(mockFXConversions[i]);
      if ((i + 1) % 10 === 0) {
        console.log(`Added ${i + 1}/${count} FX conversions`);
      }
    } catch (error) {
      console.error(`Error adding FX conversion ${i + 1}:`, error);
    }
  }

  console.log('Finished adding mock FX conversions');
}

// Generate mock positions with realistic transaction sequences
// Each position will have 1-5 transactions (starting with a BUY)
export function generateMockPositionsAndTransactions(positionCount: number): {
  positions: Record<string, unknown>[];
  transactions: Record<string, unknown>[];
} {
  const stockTickers = [
    'AAPL',
    'GOOGL',
    'MSFT',
    'AMZN',
    'TSLA',
    'META',
    'NVDA',
    'SPY',
    'QQQ',
    'VOO',
    'DIS',
    'NFLX',
    'AMD',
    'INTC',
    'BABA',
  ];
  const cryptoTickers = [
    'BTC',
    'ETH',
    'SOL',
    'ADA',
    'DOT',
    'MATIC',
    'AVAX',
    'LINK',
    'UNI',
    'ATOM',
  ];
  const stockExchanges = ['NYSE', 'NASDAQ', 'LSE', 'TSE', 'HKEX'];
  const cryptoExchanges = ['Binance', 'Coinbase', 'Kraken', 'Gemini', 'FTX'];

  const allPositions: Record<string, unknown>[] = [];
  const allTransactions: Record<string, unknown>[] = [];

  const endDate = new Date();
  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - 1);

  for (let i = 0; i < positionCount; i++) {
    const isStock = Math.random() > 0.3; // 70% stocks, 30% crypto
    const availableTickers = isStock ? stockTickers : cryptoTickers;
    const ticker =
      availableTickers[Math.floor(Math.random() * availableTickers.length)];
    const assetType = isStock ? 'STOCK' : 'CRYPTO';
    const exchanges = isStock ? stockExchanges : cryptoExchanges;
    const exchange = exchanges[Math.floor(Math.random() * exchanges.length)];

    // Remove ticker from available pool to avoid duplicates
    const tickerIndex = availableTickers.indexOf(ticker);
    if (tickerIndex > -1) {
      availableTickers.splice(tickerIndex, 1);
    }

    // Generate 1-5 transactions for this position
    const txnCount = Math.floor(randomInRange(1, 6));
    const positionStartDate = randomDate(startDate, endDate);
    let currentDate = new Date(positionStartDate);
    let totalQuantity = 0;
    let lastTransactionDate: string = positionStartDate.toISOString();

    for (let j = 0; j < txnCount; j++) {
      let type: 'BUY' | 'SELL' | 'DIVIDEND';

      if (j === 0) {
        // First transaction must be BUY
        type = 'BUY';
      } else if (totalQuantity > 0 && Math.random() > 0.6) {
        // 40% chance of SELL if we have quantity
        type = 'SELL';
      } else if (Math.random() > 0.8 && totalQuantity > 0) {
        // 20% chance of DIVIDEND if we have quantity
        type = 'DIVIDEND';
      } else {
        // Otherwise BUY
        type = 'BUY';
      }

      // Add some days between transactions (1-60 days)
      if (j > 0) {
        currentDate = new Date(
          currentDate.getTime() + randomInRange(1, 60) * 24 * 60 * 60 * 1000,
        );
        // Don't exceed end date
        if (currentDate > endDate) {
          currentDate = new Date(
            endDate.getTime() - randomInRange(1, 30) * 24 * 60 * 60 * 1000,
          );
        }
      }

      if (type === 'BUY') {
        const quantity = parseFloat(
          randomInRange(1, 100).toFixed(isStock ? 2 : 8),
        );
        totalQuantity += quantity;
        allTransactions.push({
          date: currentDate.toISOString(),
          type,
          ticker,
          assetType,
          quantity: D(quantity),
          price: D(
            randomInRange(isStock ? 50 : 1000, isStock ? 500 : 50000).toFixed(
              2,
            ),
          ),
          fees: D(randomInRange(0, 10).toFixed(2)),
          amount: D(0),
          tags: [],
          remarks:
            Math.random() > 0.8
              ? `Opening/adding to ${ticker} position`
              : undefined,
        });
      } else if (type === 'SELL') {
        // Sell between 10% to 100% of current quantity
        const sellPercentage = randomInRange(0.1, 1);
        const quantity = parseFloat(
          (totalQuantity * sellPercentage).toFixed(isStock ? 2 : 8),
        );
        totalQuantity -= quantity;
        allTransactions.push({
          date: currentDate.toISOString(),
          type,
          ticker,
          assetType,
          quantity: D(quantity),
          price: D(
            randomInRange(isStock ? 50 : 1000, isStock ? 500 : 50000).toFixed(
              2,
            ),
          ),
          fees: D(randomInRange(0, 10).toFixed(2)),
          amount: D(0),
          tags: [],
          remarks:
            Math.random() > 0.8
              ? `Reducing/closing ${ticker} position`
              : undefined,
        });
      } else {
        // DIVIDEND
        allTransactions.push({
          date: currentDate.toISOString(),
          type,
          ticker,
          assetType,
          amount: D(randomInRange(10, 500).toFixed(2)),
          fees: D(0),
          tags: [],
          remarks:
            Math.random() > 0.8 ? `${ticker} dividend payment` : undefined,
        });
      }

      // Track last transaction date
      if (currentDate > new Date(lastTransactionDate)) {
        lastTransactionDate = currentDate.toISOString();
      }
    }

    // Create position record
    const initialPrice = parseFloat(
      randomInRange(isStock ? 50 : 1000, isStock ? 500 : 50000).toFixed(2),
    );
    const position = {
      ticker,
      assetType,
      exchange,
      entryDate: positionStartDate.toISOString(),
      exitDate: totalQuantity === 0 ? lastTransactionDate : null,
      initialStopLoss:
        Math.random() > 0.5
          ? parseFloat((initialPrice * randomInRange(0.85, 0.95)).toFixed(2))
          : null,
      currentStopLoss:
        Math.random() > 0.5
          ? parseFloat((initialPrice * randomInRange(0.9, 0.98)).toFixed(2))
          : null,
      tags: [],
      remarks: Math.random() > 0.7 ? `Mock ${ticker} position for testing` : '',
    };

    allPositions.push(position);
  }

  // Sort transactions by date descending (newest first)
  const sortedTransactions = allTransactions.sort(
    (a, b) =>
      new Date(b.date as string).getTime() -
      new Date(a.date as string).getTime(),
  );

  return { positions: allPositions, transactions: sortedTransactions };
}

// Legacy function for backward compatibility
export function generateMockPositions(
  positionCount: number,
): Record<string, unknown>[] {
  const result = generateMockPositionsAndTransactions(positionCount);
  return result.transactions;
}

// Batch add function for positions
export async function batchAddMockPositions(
  positionCount: number,
  addPositionFn: (position: Record<string, unknown>) => Promise<unknown>,
  addTransactionFn: (txn: Record<string, unknown>) => Promise<unknown>,
): Promise<void> {
  const { positions, transactions } =
    generateMockPositionsAndTransactions(positionCount);
  console.log(
    `Adding ${positionCount} positions and ${transactions.length} transactions...`,
  );

  // First, create all position records
  for (let i = 0; i < positions.length; i++) {
    try {
      await addPositionFn(positions[i]);
      console.log(
        `Added position ${i + 1}/${positions.length}: ${positions[i].ticker}`,
      );
    } catch (error) {
      console.error(`Error adding position ${i + 1}:`, error);
    }
  }

  // Then, add all transactions
  for (let i = 0; i < transactions.length; i++) {
    try {
      await addTransactionFn(transactions[i]);

      // Add delay every 5 transactions to avoid overwhelming the server
      if ((i + 1) % 5 === 0) {
        console.log(`Added ${i + 1}/${transactions.length} transactions`);
        await new Promise((resolve) => setTimeout(resolve, 500)); // 500ms delay
      }
    } catch (error) {
      console.error(`Error adding transaction ${i + 1}:`, error);
      // Continue with next transaction instead of failing completely
    }
  }

  console.log(
    `Finished adding ${positionCount} mock positions and ${transactions.length} transactions`,
  );
}
