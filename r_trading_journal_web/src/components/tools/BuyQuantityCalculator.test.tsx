import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';
import type { StockSymbolSearchMatch } from '../../types';
import { Decimal } from '../../utils/decimal';
import { MaskingProvider } from '../../masking-context';

// What the data hooks answer, set by each test.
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
const portfolioMetrics = vi.fn<(enabled: boolean) => QueryAnswer<unknown>>();
vi.mock('../../hooks', () => ({
  usePortfolioMetrics: (enabled: boolean) => portfolioMetrics(enabled),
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
// What the calculator last gave the search hook (to fire its `onPick`).
let searchOptions: { onPick?: (match: StockSymbolSearchMatch) => void } = {};
vi.mock('../positions/useStockSymbolSearch', () => ({
  useStockSymbolSearch: (options: typeof searchOptions) => {
    searchOptions = options;
    return {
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
    };
  },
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

// The real picker is a Radix menu; a plain <select> stands for it here.
vi.mock('../ds-primitives/currency-select', () => ({
  CurrencySelect: ({
    value,
    onValueChange,
    'aria-label': ariaLabel,
  }: {
    value: string;
    onValueChange: (next: string) => void;
    'aria-label'?: string;
  }) => (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {['', 'HKD', 'USD', 'JPY'].map((code) => (
        <option key={code} value={code}>
          {code}
        </option>
      ))}
    </select>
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
      <MaskingProvider>
        <BuyQuantityCalculator baseCurrency={baseCurrency} />
      </MaskingProvider>
    </I18nextProvider>,
  );
}

const typeAmount = (text: string) =>
  fireEvent.change(screen.getByLabelText(/Amount/), {
    target: { value: text },
  });

/** The price input (not the "Price currency" picker beside it). */
const priceField = () => screen.getByLabelText(/^Price\*$/);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  portfolioMetrics.mockReturnValue({});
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
    // No ticker, so the price's currency is not known yet.
    expect(priceField()).toBeDisabled();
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

    expect(screen.getAllByText('Fetching live price…')).not.toHaveLength(0);
    expect(screen.queryByText('4.3478')).toBeNull();
    expect(priceField()).toHaveValue('');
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

    expect(screen.getAllByText('Fetching live price…')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  describe('the price field', () => {
    const typePrice = (text: string) =>
      fireEvent.change(priceField(), {
        target: { value: text },
      });

    it('is filled with the live price, in the ticker currency', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      renderCalculator();

      expect(priceField()).toHaveValue('230');
      expect(
        screen.getByText(/Live price\. Type over it to use your own/),
      ).toBeInTheDocument();
    });

    it('uses a typed price instead of the live one, and can go back', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      renderCalculator();
      typeAmount('1000');
      expect(screen.getByText('4.3478')).toBeInTheDocument();

      // A limit price below the market.
      typePrice('200');
      expect(screen.getAllByText('5')).toHaveLength(2);
      expect(screen.getByText('Your price')).toBeInTheDocument();
      // The market price stays on screen to compare with.
      expect(screen.getByText('Live price')).toBeInTheDocument();
      expect(screen.getByText('230')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Use live price' }));
      expect(priceField()).toHaveValue('230');
      expect(screen.getByText('4.3478')).toBeInTheDocument();
    });

    it('does not fall back to the live price when the field is emptied', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      renderCalculator();
      typeAmount('1000');

      typePrice('');

      expect(screen.getByText('--')).toBeInTheDocument();
      expect(
        screen.getByText('Enter a price to see the quantity.'),
      ).toBeInTheDocument();
    });

    it('treats a typed zero as no price, never as a quantity', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      renderCalculator();
      typeAmount('1000');

      typePrice('0');

      expect(screen.getByText('--')).toBeInTheDocument();
    });

    it('lets a typed price stand in when the live price cannot be loaded', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ isError: true });
      renderCalculator();
      typeAmount('1000');
      expect(screen.getByText('Live price unavailable.')).toBeInTheDocument();

      typePrice('250');

      expect(screen.getAllByText('4')).toHaveLength(2);
    });

    it('drops the typed price when another ticker is picked', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      renderCalculator();
      typePrice('200');
      expect(priceField()).toHaveValue('200');

      // The search hook reports each pick; a typed price was for the old one.
      act(() => searchOptions.onPick?.(AAPL));

      expect(priceField()).toHaveValue('230');
    });
  });

  describe('a custom asset', () => {
    it('needs no ticker: the amount and a typed price are enough', () => {
      renderCalculator('HKD');
      fireEvent.click(screen.getByRole('button', { name: 'Custom' }));

      // Nothing to look up, and no exchange rate: the price starts in the
      // amount's own currency.
      expect(stockQuote).toHaveBeenLastCalledWith(null, true, {
        keepFresh: true,
      });
      expect(fxRates).toHaveBeenLastCalledWith('HKD', false, {
        keepFresh: true,
      });
      expect(
        screen.getByText('Enter a price to see the quantity.'),
      ).toBeInTheDocument();

      typeAmount('1000');
      fireEvent.change(priceField(), {
        target: { value: '300' },
      });

      expect(screen.getByText('3.3333')).toBeInTheDocument();
      expect(screen.getByText('HK$900.00')).toBeInTheDocument();
      expect(screen.getByText('HK$100.00')).toBeInTheDocument();
      // No market, so nothing is called a live price.
      expect(screen.queryByText('Live price')).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Use live price' }),
      ).toBeNull();
    });

    it('can be priced in another currency than the amount', () => {
      // Rates with base USD: 1 HKD = 0.125 USD.
      fxRates.mockReturnValue({ data: { base: 'USD', rates: { HKD: 0.125 } } });
      renderCalculator('HKD');
      fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
      typeAmount('8000');
      fireEvent.change(priceField(), { target: { value: '300' } });

      fireEvent.change(screen.getByLabelText('Price currency'), {
        target: { value: 'USD' },
      });

      expect(fxRates).toHaveBeenLastCalledWith('USD', true, {
        keepFresh: true,
      });
      // 8,000 HKD = 1,000 USD, at 300 USD each.
      expect(screen.getByText('3.3333')).toBeInTheDocument();
      expect(screen.getByText('$900.00')).toBeInTheDocument();
      expect(screen.getByText('HK$800.00')).toBeInTheDocument();
    });

    it('keeps its own currency when the amount currency changes', () => {
      fxRates.mockReturnValue({ data: { base: 'USD', rates: { JPY: 0.01 } } });
      renderCalculator('HKD');
      fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
      fireEvent.change(screen.getByLabelText('Price currency'), {
        target: { value: 'USD' },
      });

      fireEvent.change(screen.getByLabelText('Currency'), {
        target: { value: 'JPY' },
      });

      expect(screen.getByLabelText('Price currency')).toHaveValue('USD');
    });
  });

  it('waits for the settings, not for a currency pick, in NAV mode', () => {
    picked = AAPL;
    stockQuote.mockReturnValue({ data: { price: '230' } });
    portfolioMetrics.mockReturnValue({ data: { nav: new Decimal(20000) } });
    renderCalculator(null);
    fireEvent.click(screen.getByRole('tab', { name: '% of NAV' }));
    fireEvent.change(screen.getByLabelText(/^% of NAV\*$/), {
      target: { value: '5' },
    });

    expect(screen.getByText('Loading your settings…')).toBeInTheDocument();
  });

  it('keeps a typed custom price in its currency when the sizing mode changes', () => {
    fxRates.mockReturnValue({ data: { base: 'JPY', rates: { USD: 150 } } });
    portfolioMetrics.mockReturnValue({ data: { nav: new Decimal(1000) } });
    renderCalculator('USD');
    fireEvent.change(screen.getByLabelText('Currency'), {
      target: { value: 'JPY' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(priceField(), { target: { value: '1000' } });
    expect(screen.getByLabelText('Price currency')).toHaveValue('JPY');

    fireEvent.click(screen.getByRole('tab', { name: '% of NAV' }));

    // The amount is now in USD, but the 1,000 is still yen.
    expect(screen.getByLabelText('Price currency')).toHaveValue('JPY');
  });

  describe('sizing by a percent of the NAV', () => {
    const sizeByNav = () =>
      fireEvent.click(screen.getByRole('tab', { name: '% of NAV' }));
    const typePercent = (text: string) =>
      fireEvent.change(screen.getByLabelText(/^% of NAV\*$/), {
        target: { value: text },
      });

    it('does not ask for the NAV until the user sizes by it', () => {
      renderCalculator();
      expect(portfolioMetrics).toHaveBeenLastCalledWith(false);

      sizeByNav();
      expect(portfolioMetrics).toHaveBeenLastCalledWith(true);
    });

    it('spends that share of the NAV, in the base currency', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '300' } });
      fxRates.mockReturnValue({ data: { base: 'USD', rates: { HKD: 0.125 } } });
      portfolioMetrics.mockReturnValue({ data: { nav: new Decimal(160000) } });
      renderCalculator('HKD');
      // A currency picked for a typed amount does not carry over.
      fireEvent.change(screen.getByLabelText('Currency'), {
        target: { value: 'JPY' },
      });

      sizeByNav();
      expect(
        screen.getByText('Your NAV is HK$160,000.00.'),
      ).toBeInTheDocument();
      expect(screen.queryByLabelText('Currency')).toBeNull();

      // 5% of 160,000 HKD = 8,000 HKD = 1,000 USD.
      typePercent('5');
      expect(
        screen.getByText('= HK$8,000.00 of your HK$160,000.00 NAV.'),
      ).toBeInTheDocument();
      expect(screen.getByText('3.3333')).toBeInTheDocument();
      expect(screen.getByText('HK$800.00')).toBeInTheDocument();
    });

    it('keeps the typed amount for when the user switches back', () => {
      renderCalculator();
      typeAmount('1000');

      sizeByNav();
      expect(screen.getByLabelText(/^% of NAV\*$/)).toHaveValue('');

      fireEvent.click(screen.getByRole('tab', { name: 'Amount' }));
      expect(screen.getByLabelText(/Amount/)).toHaveValue('1000');
    });

    it('hides every number worked out from the NAV when amounts are hidden', () => {
      localStorage.setItem('rtj.maskAmounts', 'true');
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      portfolioMetrics.mockReturnValue({ data: { nav: new Decimal(20000) } });
      renderCalculator();
      sizeByNav();
      typePercent('5');

      // The quantity times the price would give the NAV away.
      expect(screen.queryByText('4.3478')).toBeNull();
      expect(screen.queryByText(/20,000/)).toBeNull();
      expect(screen.queryByText('$920.00')).toBeNull();
      expect(screen.queryByText('$80.00')).toBeNull();
      // The result is there, hidden: quantity, whole units, cost, left over.
      expect(screen.getAllByText('****')).toHaveLength(4);
      expect(screen.getByText('Whole units only')).toBeInTheDocument();
      // The public price stays.
      expect(screen.getByText('230')).toBeInTheDocument();
    });

    it('does not hide a typed amount when amounts are hidden', () => {
      localStorage.setItem('rtj.maskAmounts', 'true');
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      renderCalculator();
      typeAmount('1000');

      expect(screen.getByText('4.3478')).toBeInTheDocument();
    });

    it('says what it waits for: the percent, then the NAV', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      portfolioMetrics.mockReturnValue({ isLoading: true });
      renderCalculator();
      sizeByNav();
      expect(
        screen.getByText('Enter a percent of your NAV to see the quantity.'),
      ).toBeInTheDocument();

      typePercent('5');
      expect(screen.getByText('Fetching your NAV…')).toBeInTheDocument();
    });

    it('shows a gap and a retry when the NAV cannot be loaded', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      const refetch = vi.fn();
      // The last NAV is still in the query; its age is unknown.
      portfolioMetrics.mockReturnValue({
        data: { nav: new Decimal(20000) },
        isError: true,
        refetch,
      });
      renderCalculator();
      sizeByNav();
      typePercent('5');

      expect(screen.getByText('--')).toBeInTheDocument();
      expect(screen.getByText('Your NAV is unavailable.')).toBeInTheDocument();
      expect(screen.queryByText(/20,000/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(refetch).toHaveBeenCalledTimes(1);
    });

    it('shows a gap, never a quantity, for a NAV of zero or less', () => {
      picked = AAPL;
      stockQuote.mockReturnValue({ data: { price: '230' } });
      portfolioMetrics.mockReturnValue({ data: { nav: new Decimal(-500) } });
      renderCalculator();
      sizeByNav();
      typePercent('5');

      expect(screen.getByText('--')).toBeInTheDocument();
      expect(
        screen.getByText('Your NAV is zero or negative.'),
      ).toBeInTheDocument();
    });
  });
});
