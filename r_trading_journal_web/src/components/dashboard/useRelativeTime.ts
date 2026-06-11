import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

/** Re-render cadence — coarse enough to be cheap, fine enough for "min ago". */
const TICK_MS = 30_000;

// The wall clock is external mutable state, so it is read through
// useSyncExternalStore (render stays pure). The snapshot is quantised to the
// tick size so it only "changes" once per interval.
const subscribeToClock = (onTick: () => void) => {
  const id = setInterval(onTick, TICK_MS);
  return () => clearInterval(id);
};
const getClockTick = () => Math.floor(Date.now() / TICK_MS);

/**
 * Localised relative-time caption for a past timestamp (e.g. the metrics
 * query's `dataUpdatedAt`): "just now" / "3 min ago" / "2 h ago" / "5 d ago",
 * refreshed every 30s. Returns `null` when the timestamp is absent (0 =
 * TanStack Query's "never fetched") — render a gap, never a fabricated time.
 */
export function useRelativeTime(
  timestampMs: number | undefined,
): string | null {
  const { t } = useTranslation();
  const tick = useSyncExternalStore(subscribeToClock, getClockTick);

  if (!timestampMs) return null;

  const elapsedMs = tick * TICK_MS - timestampMs;
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 1) return t('dashboard.justNow');
  if (minutes < 60) return t('dashboard.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('dashboard.hoursAgo', { count: hours });
  return t('dashboard.daysAgo', { count: Math.floor(hours / 24) });
}
