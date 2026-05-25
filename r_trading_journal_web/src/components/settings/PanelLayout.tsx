import type { ReactNode } from 'react';
import { PanelHead } from './PanelHead';
import { SettingsSaveBar } from './SettingsSaveBar';
import { useUnsavedGuard } from './useUnsavedGuard';

interface PanelLayoutProps {
  title: string;
  sub?: string;
  children: ReactNode;
  /** Omit the save bar entirely (stub panels, read-only panels). */
  hideSaveBar?: boolean;
  dirty?: boolean;
  saving?: boolean;
  onSave?: () => void;
  onDiscard?: () => void;
  primaryLabel?: string;
}

export function PanelLayout({
  title,
  sub,
  children,
  hideSaveBar,
  dirty = false,
  saving = false,
  onSave,
  onDiscard,
  primaryLabel,
}: PanelLayoutProps) {
  // Unsaved-guard fires whenever the panel has dirty state — even when the
  // save bar is hidden (e.g. the Password panel's initial-set flow submits
  // via the Google button, but typed passwords still warrant a leave prompt).
  useUnsavedGuard(dirty);

  return (
    <>
      <PanelHead title={title} sub={sub} />
      {children}
      {!hideSaveBar && onSave && onDiscard && (
        <SettingsSaveBar
          dirty={dirty}
          saving={saving}
          onSave={onSave}
          onDiscard={onDiscard}
          primaryLabel={primaryLabel}
        />
      )}
    </>
  );
}

/** Bordered card used as the standard panel content container. */
export function PanelCard({
  children,
  className,
  noPad,
  quiet,
}: {
  children: ReactNode;
  className?: string;
  noPad?: boolean;
  quiet?: boolean;
}) {
  return (
    <div
      className={[
        'rounded-lg border border-border shadow-sm',
        quiet ? 'bg-surface-muted' : 'bg-surface',
        noPad ? '' : 'px-5 py-4',
        '[&+&]:mt-3.5',
        className ?? '',
      ].join(' ')}
    >
      {children}
    </div>
  );
}
