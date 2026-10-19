import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Bell, ChevronRight } from 'lucide-react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from './ds-primitives/popover';
import {
  useMarkAllNotificationsRead,
  useNotifications,
  useUserTimezone,
} from '../hooks';
import { formatDate, formatTime } from '../utils/datetime';
import { classifyNotificationUrl } from '../utils/notificationUrl';
import type { AppNotification } from '../types';

/**
 * "Today · 14:30" / "Yesterday · 14:30" / "2026-05-27 · 14:30" — calendar-day
 * comparison in the journal timezone. The "yesterday" probe instant (now −
 * 24h) can mislabel within an hour of a DST transition; accepted for a
 * display-only caption.
 */
function formatNotifTime(
  iso: string,
  timeZone: string,
  labels: { today: string; yesterday: string },
): string {
  const now = new Date();
  const day = formatDate(iso, timeZone);
  const time = formatTime(iso, timeZone);
  if (day === formatDate(now, timeZone)) return `${labels.today} · ${time}`;
  if (day === formatDate(new Date(now.getTime() - 86_400_000), timeZone))
    return `${labels.yesterday} · ${time}`;
  return `${day} · ${time}`;
}

interface NotificationItemProps {
  notification: AppNotification;
  /** Unread at the moment the popup opened — keeps the per-item marker. */
  fresh: boolean;
  timeZone: string;
  onNavigate: (url: string, kind: 'internal' | 'external') => void;
}

function NotificationItem({
  notification: n,
  fresh,
  timeZone,
  onNavigate,
}: NotificationItemProps) {
  const { t } = useTranslation();
  const labels = {
    today: t('notifications.today'),
    yesterday: t('notifications.yesterday'),
  };
  // null = no url OR a url outside the allowed contract → read-only item.
  const url = n.url;
  const urlKind = url ? classifyNotificationUrl(url) : null;

  const inner = (
    <>
      <span
        aria-hidden="true"
        className={`shrink-0 w-1.5 h-1.5 mt-1.5 rounded-full ${
          fresh ? 'bg-destructive' : 'bg-transparent'
        }`}
      />
      <span className="flex flex-col gap-0.5 min-w-0 flex-1">
        {n.title && (
          <span className="font-semibold leading-[1.4] text-fg">{n.title}</span>
        )}
        <span
          className={`leading-[1.4] ${
            fresh && !n.title ? 'font-semibold' : 'font-medium'
          }`}
        >
          {n.body}
        </span>
        <span className="text-[11px] text-fg-muted tabular-nums">
          {formatNotifTime(n.createdAt, timeZone, labels)}
        </span>
      </span>
      {urlKind && (
        <span
          aria-hidden="true"
          className="shrink-0 mt-[3px] inline-flex items-center text-fg-muted opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <ChevronRight className="w-[13px] h-[13px]" />
        </span>
      )}
    </>
  );

  const itemClass =
    'w-full flex items-start gap-2 py-2 pr-2.5 pl-1.5 rounded-lg text-[12.5px] text-left text-fg';

  if (url && urlKind) {
    return (
      <button
        type="button"
        className={`${itemClass} group cursor-pointer hover:bg-surface-sunken transition-colors`}
        onClick={() => onNavigate(url, urlKind)}
      >
        {inner}
      </button>
    );
  }
  return <div className={itemClass}>{inner}</div>;
}

/**
 * Header notification bell (between the "+ New" CTA and the avatar). The red
 * dot shows while any notification is unread; opening the popup snapshots the
 * unread set for the per-item "fresh" markers and immediately marks everything
 * read (optimistic, fire-and-forget — see useMarkAllNotificationsRead).
 */
export function NotificationBell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const timeZone = useUserTimezone() ?? 'UTC';
  const [open, setOpen] = useState(false);
  const [freshIds, setFreshIds] = useState<string[]>([]);

  const notificationsQuery = useNotifications();
  const markAllRead = useMarkAllNotificationsRead();

  const notifications = notificationsQuery.data ?? [];
  const unread = notifications.filter((n) => !n.isRead);
  const hasUnread = unread.length > 0;

  const onOpenChange = (next: boolean) => {
    if (next) {
      // Snapshot BEFORE the optimistic mark-all flips isRead in the cache.
      setFreshIds(unread.map((n) => n.id));
      if (hasUnread) markAllRead.mutate();
    }
    setOpen(next);
  };

  const onNavigate = (url: string, kind: 'internal' | 'external') => {
    setOpen(false);
    if (kind === 'internal') navigate(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={
            hasUnread
              ? t('notifications.bellAriaUnread', { count: unread.length })
              : t('notifications.bellAria')
          }
          className={`relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-border bg-surface text-fg-muted hover:text-fg hover:bg-surface-sunken transition-colors ${
            open ? 'text-fg bg-surface-sunken' : ''
          }`}
        >
          <Bell className="w-[18px] h-[18px]" />
          {hasUnread && (
            <span
              aria-hidden="true"
              className="absolute top-[5px] right-[6px] w-2 h-2 rounded-full bg-destructive ring-2 ring-surface pointer-events-none"
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={6}
        collisionPadding={16}
        className="w-[340px] max-w-[calc(100vw-32px)] rounded-xl p-1.5"
        role="dialog"
        aria-label={t('notifications.title')}
      >
        <div className="flex items-center justify-between gap-2.5 px-2.5 pt-1.5 pb-2">
          <span className="text-xs font-semibold text-fg">
            {t('notifications.title')}
          </span>
          {freshIds.length > 0 && (
            <span className="text-[10.5px] font-semibold px-[7px] py-0.5 rounded-full bg-destructive-soft text-destructive">
              {t('notifications.newCount', { count: freshIds.length })}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-px max-h-[340px] overflow-y-auto">
          {notificationsQuery.isSuccess && notifications.length === 0 && (
            <div className="px-2.5 py-[18px] text-center text-[12.5px] text-fg-muted">
              {t('notifications.empty')}
            </div>
          )}
          {notifications.map((n) => (
            <NotificationItem
              key={n.id}
              notification={n}
              fresh={freshIds.includes(n.id)}
              timeZone={timeZone}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
