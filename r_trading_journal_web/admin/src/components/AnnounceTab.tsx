import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Megaphone, Search, X } from 'lucide-react';
import { useAdminUsers, useSendAdminAnnouncement } from '../useAdmin';
import { AdminUserListItem } from '../types';
import { Button } from '@/components/ds-primitives/button';
import { Input } from '@/components/ds-primitives/input';
import { Label } from '@/components/ds-primitives/label';
import { Textarea } from '@/components/ds-primitives/textarea';
import { Segmented } from '@/components/ds';
import { useDialog } from '@/components/DialogProvider';

// Mirrors the backend notification contract (NOTIFICATION_* constants +
// NOTIFICATION_URL_PATTERN in create-notification.dto.ts) so an over-limit /
// malformed compose fails locally with a clear message, not a generic 400.
const TITLE_MAX = 200;
const BODY_MAX = 1000;
const URL_MAX = 2048;
const URL_PATTERN = /^(\/(?!\/)|https?:\/\/)/;

const SEARCH_DEBOUNCE_MS = 300;

type Audience = 'all' | 'user';

/**
 * Minimal single-user picker: debounced search over the admin user list, top
 * results selectable. Kept local — the Users tab needs a full paginated
 * table, this needs "find one person", so they intentionally don't share UI.
 */
function UserPicker({
  selected,
  onSelect,
}: {
  selected: AdminUserListItem | null;
  onSelect: (user: AdminUserListItem | null) => void;
}) {
  const { t } = useTranslation();
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const handle = setTimeout(
      () => setSearchQuery(searchInput.trim()),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(handle);
  }, [searchInput]);

  const usersQuery = useAdminUsers(
    { page: 1, pageSize: 10, search: searchQuery },
    searchQuery.length > 0 && selected === null,
  );
  const results = usersQuery.data?.data ?? [];

  if (selected) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
        <div className="min-w-0">
          <div className="text-sm font-medium text-fg truncate">
            {selected.name}
          </div>
          <div className="text-xs text-fg-muted truncate">{selected.email}</div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => onSelect(null)}
          aria-label={t('common.clear')}
        >
          <X className="w-4 h-4" />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-muted pointer-events-none" />
        <Input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder={t('admin.searchPlaceholder')}
          className="pl-9"
          aria-label={t('admin.searchPlaceholder')}
        />
      </div>
      {searchQuery && (
        <div className="rounded-lg border border-border divide-y divide-border overflow-hidden">
          {usersQuery.isLoading ? (
            <div className="px-3 py-2 text-sm text-fg-muted">
              {t('common.loading')}
            </div>
          ) : results.length === 0 ? (
            <div className="px-3 py-2 text-sm text-fg-muted">
              {t('admin.noUsersSearchDesc')}
            </div>
          ) : (
            results.map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => onSelect(u)}
                className="w-full text-left px-3 py-2 hover:bg-surface-sunken transition-colors"
              >
                <div className="text-sm font-medium text-fg">{u.name}</div>
                <div className="text-xs text-fg-muted">{u.email}</div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function AnnounceTab() {
  const { t } = useTranslation();
  const dialog = useDialog();
  const sendAnnouncement = useSendAdminAnnouncement();

  const [audience, setAudience] = useState<Audience>('all');
  const [targetUser, setTargetUser] = useState<AdminUserListItem | null>(null);
  const [enTitle, setEnTitle] = useState('');
  const [enBody, setEnBody] = useState('');
  const [zhTitle, setZhTitle] = useState('');
  const [zhBody, setZhBody] = useState('');
  const [url, setUrl] = useState('');

  const trimmedUrl = url.trim();
  const urlInvalid = trimmedUrl !== '' && !URL_PATTERN.test(trimmedUrl);
  // The zh-TW variant needs a body; a title without a body has nothing to
  // attach to (recipients would fall back to en anyway) — treated as invalid
  // instead of silently dropping the title.
  const zhTitleWithoutBody = zhTitle.trim() !== '' && zhBody.trim() === '';
  const canSend =
    enBody.trim() !== '' &&
    !urlInvalid &&
    !zhTitleWithoutBody &&
    (audience === 'all' || targetUser !== null) &&
    !sendAnnouncement.isPending;

  const resetForm = () => {
    setEnTitle('');
    setEnBody('');
    setZhTitle('');
    setZhBody('');
    setUrl('');
    setTargetUser(null);
  };

  const handleSend = async () => {
    if (!canSend) return;
    const confirmed = await dialog.confirm(
      audience === 'all'
        ? t('admin.announceConfirmAll')
        : t('admin.announceConfirmUser', { user: targetUser?.email }),
    );
    if (!confirmed) return;
    try {
      const result = await sendAnnouncement.mutateAsync({
        audience,
        ...(audience === 'user' ? { userId: targetUser?.id } : {}),
        en: {
          ...(enTitle.trim() ? { title: enTitle.trim() } : {}),
          body: enBody.trim(),
        },
        ...(zhBody.trim()
          ? {
              zhTW: {
                ...(zhTitle.trim() ? { title: zhTitle.trim() } : {}),
                body: zhBody.trim(),
              },
            }
          : {}),
        ...(trimmedUrl ? { url: trimmedUrl } : {}),
      });
      resetForm();
      await dialog.success(
        t('admin.announceSent', { count: result.recipientCount }),
      );
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      <section className="space-y-2">
        <Label>{t('admin.audience')}</Label>
        <Segmented<Audience>
          options={[
            { value: 'all', label: t('admin.audienceAll') },
            { value: 'user', label: t('admin.audienceUser') },
          ]}
          value={audience}
          onChange={setAudience}
          aria-label={t('admin.audience')}
        />
        {audience === 'user' && (
          <UserPicker selected={targetUser} onSelect={setTargetUser} />
        )}
      </section>

      <section className="space-y-2">
        <Label htmlFor="announce-en-title">{t('admin.enContent')}</Label>
        <Input
          id="announce-en-title"
          value={enTitle}
          onChange={(e) => setEnTitle(e.target.value)}
          maxLength={TITLE_MAX}
          placeholder={t('admin.titleOptional')}
        />
        <Textarea
          value={enBody}
          onChange={(e) => setEnBody(e.target.value)}
          maxLength={BODY_MAX}
          rows={4}
          placeholder={t('admin.bodyRequired')}
          aria-label={t('admin.enBodyLabel')}
        />
      </section>

      <section className="space-y-2">
        <Label htmlFor="announce-zh-title">{t('admin.zhContent')}</Label>
        <Input
          id="announce-zh-title"
          value={zhTitle}
          onChange={(e) => setZhTitle(e.target.value)}
          maxLength={TITLE_MAX}
          placeholder={t('admin.titleOptional')}
        />
        <Textarea
          value={zhBody}
          onChange={(e) => setZhBody(e.target.value)}
          maxLength={BODY_MAX}
          rows={4}
          placeholder={t('admin.zhBodyPlaceholder')}
          aria-label={t('admin.zhBodyLabel')}
        />
        {zhTitleWithoutBody && (
          <p className="text-xs text-destructive">
            {t('admin.zhTitleNeedsBody')}
          </p>
        )}
        <p className="text-xs text-fg-muted">{t('admin.zhFallbackHint')}</p>
      </section>

      <section className="space-y-2">
        <Label htmlFor="announce-url">{t('admin.urlOptional')}</Label>
        <Input
          id="announce-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          maxLength={URL_MAX}
          placeholder={t('admin.urlPlaceholder')}
        />
        {urlInvalid && (
          <p className="text-xs text-destructive">{t('admin.urlInvalid')}</p>
        )}
      </section>

      <Button onClick={handleSend} disabled={!canSend}>
        <Megaphone className="w-4 h-4 mr-1.5" />
        {t('admin.send')}
      </Button>
    </div>
  );
}
