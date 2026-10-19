import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../ds';
import { ClosedPositionCard } from '../../positions/ClosedPositionCard';
import { ClosedPositionTable } from '../../positions/ClosedPositionTable';
import { OpenPositionCard } from '../../positions/OpenPositionCard';
import { PositionTable } from '../../positions/PositionTable';
import { RValueSummary } from '../../settings/RValueSummary';
import {
  closedReturnR,
  formatNumberClean,
  formatReturnR,
} from '../../../utils/calculations';
import type { OpenPosition } from '../../../types';
import { keepVisible } from '../../../utils/masking';
import { DemoData } from '../demo/DemoData';
import { getDemoAccount, pickById } from '../demo/demoLedger';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';

// Phone-sized screens get the app's phone cards, drawn about phone wide.
// Bigger screens get the desktop table rows (see `CroppedTable`).
const WIDTHS: PreviewWidths = {
  phone: 400,
  small: 400,
  tablet: 480,
  desktop: 720,
};

// The desktop tables are drawn at a normal desktop width. Only their right
// end (where the R columns are) fits in the picture; the left end is cut
// off on purpose.
const TABLE_WIDTH = 1180;

const noop = () => {};

/**
 * Two open trades of very different size and asset, and a loser. Their
 * tags are left out on purpose (`tags={[]}`): this picture is about R.
 */
const OPEN_IDS = ['demo-nvda-swing', 'demo-btc'];
const CLOSED_IDS = ['demo-toyota'];

/** "1.2R", as the positions table writes a size in R. */
const sizeInR = (position: OpenPosition) =>
  `${keepVisible(formatNumberClean(position.positionSizeInR, 2))}R`;
const NO_SELECTION = new Set<string>();

/** A desktop table cut to its right end, with a soft fade on the cut edge. */
function CroppedTable({ children }: { children: ReactNode }) {
  return (
    <Card flush className="relative overflow-hidden">
      {/* Right-aligned, so the part that does not fit is the left. */}
      <div className="flex justify-end">
        <div className="shrink-0" style={{ width: TABLE_WIDTH }}>
          {children}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-y-0 left-0 w-12 bg-gradient-to-r from-surface to-transparent" />
    </Card>
  );
}

/**
 * The "You can measure every trade in R" picture, from the app's own components
 * on the demo account: the size of 1R (from Settings), two open trades with
 * their size in R, and a closed trade with its result in R.
 *
 * Like the app's positions page, it shows table rows from Tailwind `md`
 * (768px) up and cards below it. `md` follows the real screen, like the
 * stage width does.
 */
export function RiskPreview() {
  const { t } = useTranslation();
  const account = getDemoAccount();
  const { baseCurrency, fxRates, rValue, rPercentage } = account;
  const open = pickById(account.openPositions, OPEN_IDS);
  const closed = pickById(account.closedPositions, CLOSED_IDS);

  return (
    <PreviewFrame
      // The numbers come from the demo account, so the words always match
      // the picture.
      label={t('landing.previewRisk', {
        percent: rPercentage.toString(),
        nvda: sizeInR(open[0]),
        btc: sizeInR(open[1]),
        toyota: formatReturnR(
          closedReturnR(closed[0], baseCurrency, fxRates, rValue),
        ),
      })}
      widths={WIDTHS}
    >
      <DemoData>
        <div className="flex flex-col gap-3 bg-bg-page p-4">
          <RValueSummary
            rValue={rValue}
            nav={account.metrics.nav}
            percentage={rPercentage}
            currency={baseCurrency}
          />

          {/* Desktop: table rows. */}
          <div className="hidden flex-col gap-3 md:flex">
            <CroppedTable>
              <PositionTable
                positions={open}
                tags={[]}
                baseCurrency={baseCurrency}
                fxRates={fxRates}
                selectedIds={NO_SELECTION}
                onToggleSelect={noop}
                selectAllChecked={false}
                onSelectAllChange={noop}
                onView={noop}
                onAddTransaction={noop}
                sortBy={null}
                sortDir="desc"
                onSortChange={noop}
                onPerfCycle={noop}
                onNavCycle={noop}
                deltaMode="pct"
                onToggleDeltaMode={noop}
              />
            </CroppedTable>
            <CroppedTable>
              <ClosedPositionTable
                positions={closed}
                tags={[]}
                baseCurrency={baseCurrency}
                fxRates={fxRates}
                rValue={rValue}
                selectedIds={NO_SELECTION}
                onToggleSelect={noop}
                selectAllChecked={false}
                onSelectAllChange={noop}
                onView={noop}
                onAddTransaction={noop}
                sortBy={null}
                sortDir="desc"
                onSortChange={noop}
              />
            </CroppedTable>
          </div>

          {/* Phone: cards. */}
          <div className="flex flex-col gap-3 md:hidden">
            {open.map((position) => (
              <OpenPositionCard
                key={position.id}
                position={position}
                tags={[]}
                baseCurrency={baseCurrency}
                fxRates={fxRates}
                deltaMode="pct"
                onToggleDeltaMode={noop}
                onView={noop}
                onAddTransaction={noop}
                onDelete={noop}
              />
            ))}
            {closed.map((position) => (
              <ClosedPositionCard
                key={position.id}
                position={position}
                tags={[]}
                baseCurrency={baseCurrency}
                fxRates={fxRates}
                rValue={rValue}
                onView={noop}
                onAddTransaction={noop}
                onDelete={noop}
              />
            ))}
          </div>
        </div>
      </DemoData>
    </PreviewFrame>
  );
}
