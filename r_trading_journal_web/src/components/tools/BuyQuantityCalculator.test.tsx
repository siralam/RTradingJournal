import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';
import type { StockSymbolSearchMatch } from '../../types';

// What the three data hooks answer, set by each test.
interface QueryAnswer<T> {
  data?: T;
  isLoading?: boolean;
  isFetching?: boolean;
  isError?: boolean;
  error?: unknown;
  /** When the answer arrived. Left out = just now. */
  dataUpdatedAt?: number;
  refetch?: () => void;
}
/** An answer as the hooks give it: fetched just now unless the test says. */
function answered<T>(answer: QueryAnswer<T>): QueryAnswer<T> {
  return { dataUpdatedAt: Date.now(), ...answer };
}
const stockQuote =
  vi.fn<
    (
      symbol: string | null,
      enabled: boolean,
      options: object,
    ) => QueryAnswer<unknown>
  >();
const cryptoQuote =
  vi.fn<
    (
      ticker: string | null,
      id: string | null,
      enabled: boolean,
      options: object,
    ) => QueryAnswer<unknown>
  >();
const fxRates =
  vi.fn<
    (base: string, enabled: boolean, options: object) => QueryAnswer<unknown>
  >();
vi.mock('../../hooks', () => ({
  useStockQuote: (...args: [string | null, boolean, object]) =>
    answered(stockQuote(...args)),
  useCryptoQuote: (...args: [string | null, string | null, boolean, object]) =>
    answered(cryptoQuote(...args)),
  useFxRates: (base: string, enabled: boolean, options: object) =>
    fxRates(base, enabled, options),
}));

// The stock the user has "picked" (the search itself has its own tests).
let picked: StockSymbolSearchMatch | null = null;
const resetSearch = vi.fn();
vi.mock('../positions/useStockSymbolSearch', () => ({
  useStockSymbolSearch: () => ({
    status: picked ? 'matched' : 'idle',
    matches: picked ? [picked] : [],
    selected: picked,
    pick: vi.fn(),
    showAll: false,
    setShowAll: vi.fn(),
    handleTickerChange: vi.fn(),
    handleTickerBlur: vi.fn(),
    retry: vi.fn(),
    reset: resetSearch,
  }),
}));
// The coin list has its own screen; here a button stands for "pick PEPE".
vi.mock('../ds-primitives/crypto-coin-search', () => ({
  CryptoCoinSearch: ({
    onSelect,
  }: {
    onSelect: (coin: {
      id: string;
      symbol: string;
      name: string;
      marketCapRank: null;
      imageUrl: null;
    }) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        onSelect({
          id: 'coin-pepe',
          symbol: 'PEPE',
          name: 'Pepe',
          marketCapRank: null,
          imageUrl: null,
        })
      }
    >
      pick PEPE
    </button>
  ),
}));

import { ApiError } from '../../utils/api';
import { BuyQuantityCalculator } from './BuyQuantityCalculator';

const AAPL: StockSymbolSearchMatch = {
  canonicalSymbol: 'AAPL',
  displaySymbol: 'AAPL',
  description: 'Apple Inc',
  exchange: { id: 'us', exchangeCode: 'US', name: 'NASDAQ', currency: 'USD' },
};

function renderCalculator(baseCurrency: string | null = 'USD') {
  return render(
    <I18nextProvider i18n={i18n}>
      <BuyQuantityCalculator baseCurrency={baseCurrency} />
    </I18nextProvider>,
  );
}

const typeAmount = (text: string) =>
  fireEvent.change(screen.getByLabelText(/Amount/), {
    target: { value: text },
  });

beforeEach(() => {
  vi.clearAllMocks();
  void i18n.changeLanguage('en');
  picked = null;
  stockQuote.mockReturnValue({});
  cryptoQuote.mockReturnValue({});
  fxRates.mockReturnValue({});
});

describe('BuyQuantityCalculator', () => {
  it('asks for a ticker first, and shows a gap, not a zero', () => {
    renderCalculator();

    expect(screen.getByText('--')).toBeInTheDocument();
    expect(
      screen.getByText('Pick a ticker to see the quantity.'),
    ).toBeInTheDocument();
    // Only assets with a live price are offered.
    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
  });

  it('works out the quantity once the price is loaded, and again when the amount changes', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '230' } });
    renderCalculator();

    expect(
      screen.getByText('Enter an amount to see the quantity.'),
    ).toBeInTheDocument();

    typeAmount('1000');
    expect(screen.getByText('4.3478')).toBeInTheDocument();
    // Whole units, their cost and what is left.
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('$920.00')).toBeInTheDocument();
    expect(screen.getByText('$80.00')).toBeInTheDocument();
    // Same currency on both sides: no exchange rate is asked for or shown.
    expect(fxRates).toHaveBeenLastCalledWith('USD', false, { keepFresh: true });
    expect(screen.queryByText('Exchange rate')).toBeNull();

    typeAmount('2300');
    expect(screen.getAllByText('10')).toHaveLength(2);
  });

  it('starts on the base currency and converts with the live rate', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '300' } });
    // Rates with base USD: 1 HKD = 0.125 USD.
    fxRates.mockReturnValue({ data: { base: 'USD', rates: { HKD: 0.125 } } });
    renderCalculator('HKD');

    typeAmount('8000');

    expect(fxRates).toHaveBeenLastCalledWith('USD', true, { keepFresh: true });
    expect(screen.getByText('3.3333')).toBeInTheDocument();
    expect(screen.getByText('1 USD = 8 HKD')).toBeInTheDocument();
    // The cost is in the price currency, the rest in the user's money.
    expect(screen.getByText('$900.00')).toBeInTheDocument();
    // ...and again in the user's money, so cost + left over = the 8,000 typed.
    expect(screen.getByText('Cost in HKD')).toBeInTheDocument();
    expect(screen.getByText('HK$7,200.00')).toBeInTheDocument();
    expect(screen.getByText('HK$800.00')).toBeInTheDocument();
  });

  it('does not use an old price after a refresh has failed', () => {
    // The query keeps its last answer when a later fetch fails. That price
    // has an unknown age, so it must not be shown as live.
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '230' }, isError: true });
    renderCalculator();
    typeAmount('1000');

    expect(screen.getByText('Live price unavailable.')).toBeInTheDocument();
    expect(screen.queryByText('4.3478')).toBeNull();
    expect(screen.queryByText('Live price')).toBeNull();
  });

  it('keeps the price fresh while the page stays open', () => {
    picked = AAPL;
    renderCalculator();

    expect(stockQuote).toHaveBeenLastCalledWith('AAPL', true, {
      keepFresh: true,
    });
  });

  it('does not use a price fetched long ago (the tab was in the background)', () => {
    // Refreshing stops in a background tab; the old price is still in the
    // query when the user comes back.
    picked = AAPL;
    stockQuote.mockReturnValue({
      data: { price: '230' },
      dataUpdatedAt: Date.now() - 3 * 60 * 60 * 1000,
      isFetching: true,
    });
    renderCalculator();
    typeAmount('1000');

    expect(screen.getByText('Fetching live price…')).toBeInTheDocument();
    expect(screen.queryByText('4.3478')).toBeNull();
  });

  it('does not say "fetching" on each refresh of a good price', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '230' }, isFetching: true });
    renderCalculator();

    // No amount yet: the hint stays, the price row stays.
    expect(
      screen.getByText('Enter an amount to see the quantity.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Live price')).toBeInTheDocument();
  });

  it('does not use an old exchange rate after a refresh has failed', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '300' } });
    fxRates.mockReturnValue({
      data: { base: 'USD', rates: { HKD: 0.125 } },
      isError: true,
    });
    renderCalculator('HKD');
    typeAmount('8000');

    expect(screen.getByText('Exchange rate unavailable.')).toBeInTheDocument();
    expect(screen.queryByText('3.3333')).toBeNull();
  });

  it('offers no retry for a symbol the server does not know', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({
      isError: true,
      error: new ApiError(404, 'not found'),
    });
    renderCalculator();

    expect(
      screen.getByText('No live price for this symbol.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('says it is waiting for the exchange rate', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '300' } });
    fxRates.mockReturnValue({ isLoading: true });
    renderCalculator('HKD');
    typeAmount('8000');

    expect(screen.getByText('Fetching exchange rate…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('cannot retry twice at once', () => {
    picked = AAPL;
    // A failed fetch being tried again: still failed, and fetching.
    stockQuote.mockReturnValue({
      isError: true,
      isFetching: true,
      refetch: vi.fn(),
    });
    renderCalculator();

    expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
  });

  it('prices a coin in USD and shows no whole-unit rows', () => {
    cryptoQuote.mockImplementation((ticker) =>
      ticker ? { data: { price: '0.5' } } : {},
    );
    renderCalculator('USD');
    typeAmount('100');

    fireEvent.click(screen.getByRole('button', { name: 'Crypto' }));
    // Leaving the stock side forgets its search.
    expect(resetSearch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'pick PEPE' }));

    expect(cryptoQuote).toHaveBeenLastCalledWith('PEPE', 'coin-pepe', true, {
      keepFresh: true,
    });
    expect(screen.getByText('200')).toBeInTheDocument();
    expect(screen.getByText('PEPE')).toBeInTheDocument();
    // A coin can be bought in parts: no "whole units" block.
    expect(screen.queryByText('Whole units only')).toBeNull();
    expect(screen.queryByText('Left over')).toBeNull();
  });

  it('shows a gap and a retry when the price cannot be loaded', () => {
    picked = AAPL;
    const refetch = vi.fn();
    stockQuote.mockReturnValue({ data: undefined, refetch });
    renderCalculator();
    typeAmount('1000');

    expect(screen.getByText('--')).toBeInTheDocument();
    expect(screen.getByText('Live price unavailable.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('treats a price of zero as no price', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '0' } });
    renderCalculator();
    typeAmount('1000');

    expect(screen.getByText('Live price unavailable.')).toBeInTheDocument();
  });

  it('shows a gap, never a zero quantity, when the exchange rate is missing', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '300' } });
    fxRates.mockReturnValue({ data: { base: 'USD', rates: {} } });
    renderCalculator('HKD');
    typeAmount('8000');

    expect(screen.getByText('--')).toBeInTheDocument();
    expect(screen.getByText('Exchange rate unavailable.')).toBeInTheDocument();
    // The price is still a fact worth showing.
    expect(screen.getByText('300')).toBeInTheDocument();
  });

  it('says it is waiting while the price is on its way', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ isLoading: true });
    renderCalculator();

    expect(screen.getByText('Fetching live price…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});
