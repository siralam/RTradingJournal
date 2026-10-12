import { Decimal, formatDecimal } from '../../utils/decimal';
import { keepVisible } from '../../utils/masking';

/**
 * How many units of an asset an amount of money buys.
 *
 * Two currencies are in play, and they can differ:
 *  - the MONEY currency: what the user has (their pick);
 *  - the PRICE currency: what the asset is quoted in (its exchange's
 *    currency for a stock, USD for crypto).
 */
export interface BuyQuantity {
  /** The money, turned into the price currency. */
  budget: Decimal;
  /** Units the money buys when a part of a unit can be bought. */
  exactQuantity: Decimal;
  /**
   * Units of the MONEY currency that one unit of the price currency costs
   * ("1 USD = 7.8 HKD" → 7.8). `null` when the two currencies are the same.
   */
  fxRate: Decimal | null;
  /** Buying whole units only. `null` when it was not asked for. */
  whole: {
    /** `exactQuantity` rounded DOWN — a real 0 when one unit costs more. */
    quantity: Decimal;
    /** What those units cost, in the price currency. */
    cost: Decimal;
    /**
     * The same cost in the money currency, so it can be read next to the
     * amount and the leftover. `null` when the two currencies are the same.
     */
    costInMoneyCurrency: Decimal | null;
    /** The money not used, in the money currency. */
    leftover: Decimal;
  } | null;
}

/**
 * `fxRates` must be the rates whose BASE is `priceCurrency` (the
 * `/market/fx-rates?base=` answer): `fxRates[X]` is the value of 1 X in the
 * price currency.
 *
 * Returns `null` when there is nothing true to show: no amount or price, one
 * of them not above zero, or a rate that is missing or not above zero. Never
 * a made-up 0 — a zero rate would otherwise read as "you can buy 0 units".
 */
export function calculateBuyQuantity({
  amount,
  moneyCurrency,
  priceCurrency,
  price,
  fxRates,
  wholeUnits,
}: {
  amount: Decimal | null;
  moneyCurrency: string;
  priceCurrency: string;
  price: Decimal | null;
  fxRates: Record<string, number> | null;
  wholeUnits: boolean;
}): BuyQuantity | null {
  if (amount === null || !amount.gt(0)) return null;
  if (price === null || !price.gt(0)) return null;

  // Value of 1 unit of the money currency, in the price currency.
  let moneyToPrice: Decimal | null = null;
  if (moneyCurrency !== priceCurrency) {
    const rate = fxRates?.[moneyCurrency];
    if (rate === undefined || !Number.isFinite(rate) || rate <= 0) return null;
    moneyToPrice = new Decimal(rate);
  }

  const budget = moneyToPrice ? amount.times(moneyToPrice) : amount;
  const exactQuantity = budget.div(price);

  let whole: BuyQuantity['whole'] = null;
  if (wholeUnits) {
    const quantity = exactQuantity.floor();
    const cost = quantity.times(price);
    const costInMoneyCurrency = moneyToPrice ? cost.div(moneyToPrice) : null;
    whole = {
      quantity,
      cost,
      costInMoneyCurrency,
      // amount − cost, both in the money currency. (On screen the two rows
      // can miss the typed amount by one cent: each is rounded on its own.)
      leftover: amount.minus(costInMoneyCurrency ?? cost),
    };
  }

  return {
    budget,
    exactQuantity,
    fxRate: moneyToPrice ? new Decimal(1).div(moneyToPrice) : null,
    whole,
  };
}

const QUANTITY_MAX_DP = 8;
const SMALLEST_SHOWN = new Decimal(10).pow(-QUANTITY_MAX_DP);

/**
 * Decimals worth showing for a quantity of this size: a part of a coin needs
 * many, and nobody reads the 8th decimal of a billion units.
 */
function quantityDecimals(quantity: Decimal): number {
  if (quantity.gte(1000)) return 2;
  if (quantity.gte(1)) return 4;
  return QUANTITY_MAX_DP;
}

/**
 * A quantity for the result panel: thousands separators, and 2 to 8
 * decimals by size. A quantity above zero that is too small for 8 decimals
 * is shown as "< 0.00000001", never as "0" (it is not zero).
 *
 * Not masked by the privacy toggle: the number comes from an amount the user
 * has just typed and a public price, not from the portfolio.
 */
export function formatBuyQuantity(quantity: Decimal): string {
  if (quantity.gt(0) && quantity.lt(SMALLEST_SHOWN)) {
    return `< ${keepVisible(formatDecimal(SMALLEST_SHOWN, { maxDp: QUANTITY_MAX_DP }))}`;
  }
  return keepVisible(
    formatDecimal(quantity, {
      maxDp: quantityDecimals(quantity),
      // Rounding up could show more units than the money buys.
      rounding: Decimal.ROUND_DOWN,
    }),
  );
}
