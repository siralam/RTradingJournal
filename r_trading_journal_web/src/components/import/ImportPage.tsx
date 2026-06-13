import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useIsMobile } from '../ds-primitives/use-mobile';
import { ImportChooserDialog } from './ImportChooserDialog';
import { ImportCsvWizard } from './ImportCsvWizard';
import { ImportMobileGuard } from './ImportMobileGuard';

type ImportMethod = 'none' | 'csv';

/** Dimmed skeleton shown behind the method chooser (matches the design landing). */
function ImportLandingGhost() {
  return (
    <div aria-hidden className="grid gap-3.5 opacity-50 pointer-events-none">
      <div className="h-16 rounded-lg bg-surface-sunken" />
      <div className="grid grid-cols-3 gap-3.5">
        <div className="h-24 rounded-lg bg-surface-sunken" />
        <div className="h-24 rounded-lg bg-surface-sunken" />
        <div className="h-24 rounded-lg bg-surface-sunken" />
      </div>
      <div className="h-72 rounded-lg bg-surface-sunken" />
    </div>
  );
}

/**
 * The `/import` route. Shows the CSV/AI method chooser over a dimmed landing;
 * picking CSV opens the wizard. Desktop-only (a mobile guard replaces the flow
 * below the breakpoint). Re-entry restore from the latest session arrives in
 * W1.4.
 */
export function ImportPage() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [method, setMethod] = useState<ImportMethod>('none');

  if (isMobile) {
    return <ImportMobileGuard />;
  }

  return (
    <>
      {method === 'csv' ? (
        <ImportCsvWizard onBack={() => setMethod('none')} />
      ) : (
        <ImportLandingGhost />
      )}

      <ImportChooserDialog
        open={method === 'none'}
        onCancel={() => navigate('/')}
        onPickCsv={() => setMethod('csv')}
        // onPickAi intentionally omitted — the AI route is not built yet (W1).
      />
    </>
  );
}
