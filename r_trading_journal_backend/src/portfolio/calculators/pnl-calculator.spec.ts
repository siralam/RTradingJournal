import { Decimal } from '../../common/decimal';
import {
  splitTradeQuantity,
  applyTransactionToPnl,
  applySplitToPnl,
  applyEventToPnl,
  derivePnl,
  deriveLifetimeAggregates,
  emptyAccumulator,
} from './pnl-calculator';
import { CalcTransaction, CalcSplit } from './types';

const D = (v: string | number) => new Decimal(v);

const buy = (quantity: string, price: string, fees = '0'): CalcTransaction => ({
  id: 't',
  type: 'BUY',
  ticker: 'AAPL',
  assetType: 'STOCK',
  date: '2026-01-01',
  quantity: D(quantity),
  price: D(price),
  fees: D(fees),
  amount: D(0),
  createdAt: '',
});
const sell = (
  quantity: string,
  price: string,
  fees = '0',
): CalcTransaction => ({
  ...buy(quantity, price, fees),
  type: 'SELL',
});

describe('emptyAccumulator', () => {
  it('returns zeroed accumulator with ticker+assetType', () => {
    const acc = emptyAccumulator('AAPL', 'STOCK');
    expect(acc.ticker).toBe('AAPL');
    expect(acc.assetType).toBe('STOCK');
    expect(acc.quantity.toFixed()).toBe('0');
    expect(acc.totalCost.toFixed()).toBe('0');
    expect(acc.realisedPnl.toFixed()).toBe('0');
  });
});

describe('applyTransactionToPnl — BUY', () => {
  it('adds quantity and cost (incl fees)', () => {
    const acc = applyTransactionToPnl(
      emptyAccumulator('AAPL', 'STOCK'),
      buy('10', '100', '5'),
    );
    expect(acc.quantity.toFixed()).toBe('10');
    expect(acc.totalCost.toFixed()).toBe('1005');
    expect(acc.realisedPnl.toFixed()).toBe('0');
  });

  it('accumulates multiple BUYs — totalCost drives weighted avg', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, buy('10', '200'));
    expect(acc.quantity.toFixed()).toBe('20');
    expect(acc.totalCost.toFixed()).toBe('3000');
    const pnl = derivePnl(acc, D(300));
    expect(pnl.avgEntry.toFixed()).toBe('150');
  });

  it('skips malformed transactions (missing quantity or price)', () => {
    const acc0 = emptyAccumulator('AAPL', 'STOCK');
    const bad: CalcTransaction = { ...buy('10', '100'), quantity: null };
    expect(applyTransactionToPnl(acc0, bad)).toBe(acc0);
  });
});

describe('applyTransactionToPnl — SELL', () => {
  it('reduces quantity and realises pnl (proceeds - cost basis)', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('4', '150', '2'));
    expect(acc.quantity.toFixed()).toBe('6');
    // costBasis = 4 * 100 = 400; proceeds = 4*150 - 2 = 598; realised = 198
    expect(acc.realisedPnl.toFixed()).toBe('198');
    expect(acc.totalCost.toFixed()).toBe('600');
  });

  it('full SELL zeroes quantity and leaves realised pnl', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('10', '120'));
    expect(acc.quantity.toFixed()).toBe('0');
    expect(acc.realisedPnl.toFixed()).toBe('200');
  });

  it('SELL when flat opens a short position (signed quantity)', () => {
    const acc = applyTransactionToPnl(
      emptyAccumulator('AAPL', 'STOCK'),
      sell('10', '100', '5'),
    );
    // proceeds banked = 10*100 - 5 = 995; quantity = -10; avg entry = 99.5
    expect(acc.quantity.toFixed()).toBe('-10');
    expect(acc.totalCost.toFixed()).toBe('-995');
    expect(acc.realisedPnl.toFixed()).toBe('0');
    const pnl = derivePnl(acc, D(90));
    expect(pnl.isOpen).toBe(true);
    expect(pnl.avgEntry.toFixed()).toBe('99.5');
    // marketValue = -10 * 90 = -900; unrealised = -900 - (-995) = 95
    expect(pnl.marketValue?.toFixed()).toBe('-900');
    expect(pnl.unrealisedPnl?.toFixed()).toBe('95');
  });
});

describe('applyTransactionToPnl — order independence of quantity', () => {
  it('quantity is the same regardless of BUY/SELL order on same date', () => {
    // Reproduces the MSFT bug: BUY 22 + SELL 7 should always yield qty 15.
    let accBuyFirst = emptyAccumulator('MSFT', 'STOCK');
    accBuyFirst = applyTransactionToPnl(accBuyFirst, buy('22', '426.04'));
    accBuyFirst = applyTransactionToPnl(accBuyFirst, sell('7', '386.76'));
    expect(accBuyFirst.quantity.toFixed()).toBe('15');

    let accSellFirst = emptyAccumulator('MSFT', 'STOCK');
    accSellFirst = applyTransactionToPnl(accSellFirst, sell('7', '386.76'));
    accSellFirst = applyTransactionToPnl(accSellFirst, buy('22', '426.04'));
    expect(accSellFirst.quantity.toFixed()).toBe('15');
  });
});

describe('applyTransactionToPnl — short positions', () => {
  it('SELL then BUY (cover) realises pnl symmetric to long round-trip', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, sell('10', '100')); // open short, banked 1000
    acc = applyTransactionToPnl(acc, buy('10', '80')); // cover at 80, paid 800
    expect(acc.quantity.toFixed()).toBe('0');
    expect(acc.realisedPnl.toFixed()).toBe('200');
  });

  it('partial cover keeps remaining short with same avg entry', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, sell('10', '100')); // -10 @ 100
    acc = applyTransactionToPnl(acc, buy('4', '80')); // cover 4 @ 80
    expect(acc.quantity.toFixed()).toBe('-6');
    // costBasisRemoved = -1000 * 4/10 = -400; totalCost = -1000 - (-400) = -600
    expect(acc.totalCost.toFixed()).toBe('-600');
    // realised = -(4*80) - (-400) = -320 + 400 = 80
    expect(acc.realisedPnl.toFixed()).toBe('80');
  });

  it('SELL larger than long qty: same position flips to net short, realises pnl on closed portion', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100')); // long 10 @ 100
    acc = applyTransactionToPnl(acc, sell('15', '120')); // sell 15 @ 120
    // Close 10: realised = 10*120 - 10*100 = 200. Open short 5 @ 120.
    expect(acc.quantity.toFixed()).toBe('-5');
    expect(acc.realisedPnl.toFixed()).toBe('200');
    expect(acc.totalCost.toFixed()).toBe('-600');
  });

  it('BUY larger than short qty: same position flips to net long, realises pnl on closed portion', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, sell('10', '100')); // short 10 @ 100
    acc = applyTransactionToPnl(acc, buy('15', '80')); // buy 15 @ 80
    // Close 10: realised = -(10*80) - (-1000) = 200. Open long 5 @ 80.
    expect(acc.quantity.toFixed()).toBe('5');
    expect(acc.realisedPnl.toFixed()).toBe('200');
    expect(acc.totalCost.toFixed()).toBe('400');
  });

  it('flip txn prorates fees between the closed portion (realised) and the remainder (cost basis)', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100')); // long 10 @ 100
    acc = applyTransactionToPnl(acc, sell('15', '120', '15')); // sell 15 @ 120, fees 15
    // closeFees = 15 * 10/15 = 10; openFees = 5
    // close 10: proceeds = 10*120 - 10 = 1190; basis = 1000; realised = 190
    // open short 5: cost = -(5*120 - 5) = -595
    expect(acc.quantity.toFixed()).toBe('-5');
    expect(acc.realisedPnl.toFixed()).toBe('190');
    expect(acc.totalCost.toFixed()).toBe('-595');
  });
});

describe('derivePnl', () => {
  it('open position with current price yields marketValue/unrealised/totalPnl', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    const pnl = derivePnl(acc, D(150));
    expect(pnl.isOpen).toBe(true);
    expect(pnl.marketValue?.toFixed()).toBe('1500');
    expect(pnl.avgEntry.toFixed()).toBe('100');
    expect(pnl.unrealisedPnl?.toFixed()).toBe('500');
    expect(pnl.totalPnl?.toFixed()).toBe('500');
  });

  it('currentPrice=null on an OPEN position yields null marketValue/unrealised/totalPnl (never a fabricated 0)', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    const pnl = derivePnl(acc, null);
    // Mark-to-market is unknowable without a price — a 0 here would silently
    // understate NAV / P&L (convention 14).
    expect(pnl.marketValue).toBeNull();
    expect(pnl.unrealisedPnl).toBeNull();
    expect(pnl.totalPnl).toBeNull();
    expect(pnl.avgEntry.toFixed()).toBe('100');
    expect(pnl.isOpen).toBe(true);
  });

  it('currentPrice=null does not erase realised P&L — it stays on the accumulator while totalPnl is null', () => {
    // BUY 10 @ 100, SELL 5 @ 120 (realised 100), price now unavailable.
    // totalPnl includes an unknowable unrealised leg → null; the realised
    // component is still served via the position's own realisedPnl field.
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('5', '120'));
    const pnl = derivePnl(acc, null);
    expect(pnl.unrealisedPnl).toBeNull();
    expect(pnl.totalPnl).toBeNull();
    expect(acc.realisedPnl.toFixed()).toBe('100');
  });

  it('closed position (quantity=0) has no avgEntry/unrealised, totalPnl=realised', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('10', '120'));
    const pnl = derivePnl(acc, D(500));
    expect(pnl.isOpen).toBe(false);
    expect(pnl.avgEntry.toFixed()).toBe('0');
    expect(pnl.unrealisedPnl?.toFixed()).toBe('0');
    expect(pnl.totalPnl?.toFixed()).toBe('200');
  });

  it('closed position with currentPrice=null still yields genuine zeros (no price needed when flat)', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('10', '120'));
    const pnl = derivePnl(acc, null);
    expect(pnl.isOpen).toBe(false);
    expect(pnl.marketValue?.toFixed()).toBe('0');
    expect(pnl.unrealisedPnl?.toFixed()).toBe('0');
    expect(pnl.totalPnl?.toFixed()).toBe('200');
  });
});

describe('applySplitToPnl', () => {
  it('forward split scales quantity by ratio, leaves cost & realised P&L', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100')); // qty 10, cost 1000
    acc = applySplitToPnl(acc, D(4)); // 4-for-1
    expect(acc.quantity.toFixed()).toBe('40');
    expect(acc.totalCost.toFixed()).toBe('1000'); // unchanged
    expect(acc.realisedPnl.toFixed()).toBe('0');
    // avgEntry derives to 1000/40 = 25.
    expect(derivePnl(acc, D(30)).avgEntry.toFixed()).toBe('25');
  });

  it('reverse split (<1) shrinks quantity, raises avg cost', () => {
    let acc = emptyAccumulator('X', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('80', '2')); // qty 80, cost 160
    acc = applySplitToPnl(acc, D('0.125')); // 1-for-8
    expect(acc.quantity.toFixed()).toBe('10');
    expect(derivePnl(acc, D(20)).avgEntry.toFixed()).toBe('16');
  });

  it('split while flat is a no-op; shorts scale by sign', () => {
    const flat = applySplitToPnl(emptyAccumulator('X', 'STOCK'), D(3));
    expect(flat.quantity.toFixed()).toBe('0');

    let short = emptyAccumulator('X', 'STOCK');
    short = applyTransactionToPnl(short, sell('10', '50')); // qty -10
    short = applySplitToPnl(short, D(2));
    expect(short.quantity.toFixed()).toBe('-20');
  });
});

describe('deriveLifetimeAggregates', () => {
  it('empty accumulator → all null', () => {
    const agg = deriveLifetimeAggregates(emptyAccumulator('AAPL', 'STOCK'));
    expect(agg.avgEntryPrice).toBeNull();
    expect(agg.avgExitPrice).toBeNull();
    expect(agg.openedQuantity).toBeNull();
  });

  it('long round-trip: VWAP entry/exit over multiple legs, signed +qty', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, buy('10', '200'));
    acc = applyTransactionToPnl(acc, sell('20', '180'));
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('150'); // (1000+2000)/20
    expect(agg.avgExitPrice!.toFixed()).toBe('180');
    expect(agg.openedQuantity!.toFixed()).toBe('20');
  });

  it('fees are EXCLUDED from the displayed VWAPs', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100', '50'));
    acc = applyTransactionToPnl(acc, sell('10', '120', '50'));
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('100'); // not 105
    expect(agg.avgExitPrice!.toFixed()).toBe('120'); // not 115
    expect(agg.openedQuantity!.toFixed()).toBe('10');
  });

  it('short round-trip: avg entry = short-sale price, openedQuantity negative', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, sell('10', '100')); // open short
    acc = applyTransactionToPnl(acc, buy('10', '80')); // cover
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('100');
    expect(agg.avgExitPrice!.toFixed()).toBe('80');
    expect(agg.openedQuantity!.toFixed()).toBe('-10');
  });

  it('still-open position: avgExit reflects partial sells so far', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('4', '150'));
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('100');
    expect(agg.avgExitPrice!.toFixed()).toBe('150');
    expect(agg.openedQuantity!.toFixed()).toBe('10');
  });

  it('never sold: avgExit null, entry + openedQuantity set', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('100');
    expect(agg.avgExitPrice).toBeNull();
    expect(agg.openedQuantity!.toFixed()).toBe('10');
  });

  it('flip caveat: opens blend both directions; openedQuantity keeps first direction', () => {
    // long 10 @ 100, then SELL 15 @ 120 flips to short 5.
    // Documented behaviour: openNotional blends 1000 + 5*120; openDirection
    // stays long (+1); avgExit = the 10 closed @ 120.
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('15', '120'));
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed(4)).toBe('106.6667'); // 1600/15
    expect(agg.avgExitPrice!.toFixed()).toBe('120');
    expect(agg.openedQuantity!.toFixed()).toBe('15');
  });

  it('reopen-opposite path: aggregates blend, first direction wins', () => {
    // Long round-trip, then reopen as a short on the SAME position row. This
    // routes through openPart's `flat` branch (not the through-zero flip), a
    // distinct path with the same documented "first direction wins" caveat.
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100')); // long 10 @ 100
    acc = applyTransactionToPnl(acc, sell('10', '120')); // close → flat (+200)
    acc = applyTransactionToPnl(acc, sell('10', '90')); // reopen short 10 @ 90
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('95'); // (1000+900)/20 blended
    expect(agg.avgExitPrice!.toFixed()).toBe('120'); // only the one close so far
    expect(agg.openedQuantity!.toFixed()).toBe('20'); // first direction (+) wins
  });

  it('splits scale aggregate quantities → split-adjusted entry/exit; Return % basis unchanged', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('100', '100')); // openNotional 10000, openQty 100
    acc = applySplitToPnl(acc, D(2)); // 2:1 → openQty 200
    acc = applyTransactionToPnl(acc, sell('200', '52')); // post-split exit
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('50'); // 10000/200 — adjusted (raw was 100)
    expect(agg.avgExitPrice!.toFixed()).toBe('52'); // entry 50 → exit 52 = +4%, matches P&L
    expect(agg.openedQuantity!.toFixed()).toBe('200');
    // cost basis = avgEntry × |openedQty| = 50 × 200 = 10000 = openNotional (unchanged).
    expect(acc.realisedPnl.toFixed()).toBe('400'); // 200*52 − 10000
  });

  it('reverse split raises the split-adjusted entry price', () => {
    let acc = emptyAccumulator('X', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('80', '2')); // openNotional 160, openQty 80
    acc = applySplitToPnl(acc, D('0.125')); // 1-for-8 → openQty 10
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('16'); // 160/10
    expect(agg.openedQuantity!.toFixed()).toBe('10');
  });

  it('a split AFTER the position closed does NOT retro-scale the aggregates', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('100', '100'));
    acc = applyTransactionToPnl(acc, sell('100', '110')); // closed → flat
    acc = applySplitToPnl(acc, D(2)); // post-close split — must be ignored
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('100'); // actual price, NOT 50
    expect(agg.avgExitPrice!.toFixed()).toBe('110'); // actual price, NOT 55
    expect(agg.openedQuantity!.toFixed()).toBe('100');
  });

  it('a split BEFORE entry does not affect the aggregates', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applySplitToPnl(acc, D(2)); // split while flat (no position yet)
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('100');
    expect(agg.openedQuantity!.toFixed()).toBe('10');
  });

  it('re-open across a flat split: the flat split is skipped (episodes blend, see applySplitToPnl)', () => {
    // Episode 1: buy 10@100, sell 10@120 → flat. Split 2:1 WHILE FLAT (gated
    // off). Episode 2: buy 10@60, sell 10@70. The flat split must not retro-
    // scale episode 1, so the aggregates are the raw blend of both episodes.
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('10', '100'));
    acc = applyTransactionToPnl(acc, sell('10', '120'));
    acc = applySplitToPnl(acc, D(2)); // flat → openQty/closeQty untouched
    acc = applyTransactionToPnl(acc, buy('10', '60'));
    acc = applyTransactionToPnl(acc, sell('10', '70'));
    const agg = deriveLifetimeAggregates(acc);
    expect(agg.avgEntryPrice!.toFixed()).toBe('80'); // (1000+600)/20, NOT scaled
    expect(agg.avgExitPrice!.toFixed()).toBe('95'); // (1200+700)/20
    expect(agg.openedQuantity!.toFixed()).toBe('20');
  });

  it('split between exit legs: avg exit is the split-adjusted VWAP of both', () => {
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyTransactionToPnl(acc, buy('100', '100')); // openQty 100
    acc = applyTransactionToPnl(acc, sell('40', '110')); // closeQty 40, pre-split exit
    acc = applySplitToPnl(acc, D(2)); // openQty 200, closeQty 80
    acc = applyTransactionToPnl(acc, sell('120', '52')); // closeQty 200
    const agg = deriveLifetimeAggregates(acc);
    // exits adjusted: 40@110 → 80@55, plus 120@52 → (80*55 + 120*52)/200 = 53.2
    expect(agg.avgExitPrice!.toFixed(1)).toBe('53.2');
    expect(agg.avgEntryPrice!.toFixed()).toBe('50'); // 10000/200
  });
});

describe('applyEventToPnl', () => {
  it('dispatches SPLIT vs transaction by discriminant', () => {
    const split: CalcSplit = {
      type: 'SPLIT',
      ticker: 'AAPL',
      date: '2026-06-01',
      ratio: D(2),
    };
    let acc = emptyAccumulator('AAPL', 'STOCK');
    acc = applyEventToPnl(acc, buy('5', '10'));
    acc = applyEventToPnl(acc, split);
    expect(acc.quantity.toFixed()).toBe('10');
    expect(acc.totalCost.toFixed()).toBe('50');
  });
});

describe('splitTradeQuantity', () => {
  const D = (n: number) => new Decimal(n);
  it.each([
    ['opens from flat', 0, 10, 'open', '0', '10'],
    ['adds to a long', 10, 5, 'open', '0', '5'],
    ['reduces a long', 10, -4, 'close', '4', '0'],
    ['closes a long exactly', 10, -10, 'close', '10', '0'],
    ['opens a short from flat', 0, -10, 'open', '0', '10'],
    ['adds to a short', -10, -2, 'open', '0', '2'],
    ['covers part of a short', -10, 7, 'close', '7', '0'],
    ['flips long to short', 10, -14, 'flip', '10', '4'],
    ['flips short to long', -10, 16, 'flip', '10', '6'],
  ])('%s', (_label, existing, signed, kind, closeQty, openQty) => {
    const r = splitTradeQuantity(D(existing), D(signed));
    expect(r.kind).toBe(kind);
    expect(r.closeQty.toString()).toBe(closeQty);
    expect(r.openQty.toString()).toBe(openQty);
  });
});
