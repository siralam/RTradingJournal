import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlwaysVisibleAmounts } from '../../../masking-context';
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
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';
import { SAMPLE_CURRENCY } from './sampleDashboard';
import { createSampleQueryClient } from './sampleQueryClient';
import {
  SAMPLE_FX_RATES,
  SAMPLE_NAV,
  SAMPLE_R_PERCENTAGE,
  SAMPLE_R_VALUE,
  sampleBtcPosition,
  sampleNvdaPosition,
  sampleRiskAnswer,
  sampleToyotaPosition,
} from './sampleRiskTrades';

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
 * The "Measure every trade in R" picture, from the app's own components
 * with sample data: the size of 1R (from Settings), two open trades with
 * their size in R, and a closed trade with its result in R.
 *
 * Like the app's positions page, it shows table rows from Tailwind `md`
 * (768px) up and cards below it. `md` follows the real screen, like the
 * stage width does.
 */
export function RiskPreview() {
  const { t } = useTranslation();
  const [queryClient] = useState(() =>
    createSampleQueryClient(sampleRiskAnswer),
  );
  const [open] = useState(() => [sampleNvdaPosition(), sampleBtcPosition()]);
  const [closed] = useState(() => [sampleToyotaPosition()]);

  return (
    <PreviewFrame
      // The numbers come from the sample data, so the words always match
      // the picture.
      label={t('landing.previewRisk', {
        percent: SAMPLE_R_PERCENTAGE.toString(),
        nvda: sizeInR(open[0]),
        btc: sizeInR(open[1]),
        toyota: formatReturnR(
          closedReturnR(
            closed[0],
            SAMPLE_CURRENCY,
            SAMPLE_FX_RATES,
            SAMPLE_R_VALUE,
          ),
        ),
      })}
      widths={WIDTHS}
    >
      <QueryClientProvider client={queryClient}>
        <AlwaysVisibleAmounts>
          <div className="flex flex-col gap-3 bg-bg-page p-4">
            <RValueSummary
              rValue={SAMPLE_R_VALUE}
              nav={SAMPLE_NAV}
              percentage={SAMPLE_R_PERCENTAGE}
              currency={SAMPLE_CURRENCY}
            />

            {/* Desktop: table rows. */}
            <div className="hidden flex-col gap-3 md:flex">
              <CroppedTable>
                <PositionTable
                  positions={open}
                  tags={[]}
                  baseCurrency={SAMPLE_CURRENCY}
                  fxRates={SAMPLE_FX_RATES}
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
                  baseCurrency={SAMPLE_CURRENCY}
                  fxRates={SAMPLE_FX_RATES}
                  rValue={SAMPLE_R_VALUE}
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
                  baseCurrency={SAMPLE_CURRENCY}
                  fxRates={SAMPLE_FX_RATES}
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
                  baseCurrency={SAMPLE_CURRENCY}
                  fxRates={SAMPLE_FX_RATES}
                  rValue={SAMPLE_R_VALUE}
                  onView={noop}
                  onAddTransaction={noop}
                  onDelete={noop}
                />
              ))}
            </div>
          </div>
        </AlwaysVisibleAmounts>
      </QueryClientProvider>
    </PreviewFrame>
  );
}
