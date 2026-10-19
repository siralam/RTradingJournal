import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminRole, EntitlementCatalogEntry } from '../types';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ds-primitives/dialog';
import { Button } from '@/components/ds-primitives/button';
import { Input } from '@/components/ds-primitives/input';
import { Label } from '@/components/ds-primitives/label';
import { Switch } from '@/components/ds-primitives/switch';
import { DecimalInput } from '@/components/ds-primitives/decimal-input';
import { useCreateAdminRole, useUpdateAdminRole } from '../useAdmin';
import { useDialog } from '@/components/DialogProvider';
import { Decimal, parseDecimal, serializeDecimal } from '@/utils/decimal';
import { entitlementLabel } from './entitlementLabel';

interface RoleFormDialogProps {
  open: boolean;
  onClose: () => void;
  /** Null = create mode; a role = edit mode (name immutable). */
  role: AdminRole | null;
  catalog: EntitlementCatalogEntry[];
}

/**
 * Per-key editor state. A decimal key holds `Decimal | null` (null = NOT SET
 * — the role omits the key and the catalog floor applies; this is genuine
 * absence, never coerced to 0). A boolean key holds true/false; only `true`
 * is persisted (false composes identically to absent under the OR rule, so
 * the stored JSON stays minimal).
 */
type EntitlementDraft = Map<string, Decimal | null | boolean>;

/** Mirrors the backend CreateRoleDto rule so a bad name fails with a clear,
 * local message instead of the generic request-failed dialog. */
const ROLE_NAME_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/;
const ROLE_NAME_MAX = 31;
const ROLE_LABEL_MAX = 60;

function draftFromRole(
  role: AdminRole | null,
  catalog: EntitlementCatalogEntry[],
): EntitlementDraft {
  const draft: EntitlementDraft = new Map();
  for (const entry of catalog) {
    const stored = role?.entitlements[entry.key];
    if (entry.type === 'decimal') {
      draft.set(
        entry.key,
        typeof stored === 'string' ? parseDecimal(stored) : null,
      );
    } else {
      draft.set(entry.key, stored === true);
    }
  }
  return draft;
}

/**
 * Form state lives INSIDE DialogContent so Radix's unmount-on-close resets it
 * — every open seeds fresh from the current role, no prop→state sync effect.
 */
function RoleFormBody({
  role,
  catalog,
  onClose,
}: {
  role: AdminRole | null;
  catalog: EntitlementCatalogEntry[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialog = useDialog();
  const createRole = useCreateAdminRole();
  const updateRole = useUpdateAdminRole();

  const [name, setName] = useState(role?.name ?? '');
  const [label, setLabel] = useState(role?.label ?? '');
  const [draft, setDraft] = useState<EntitlementDraft>(() =>
    draftFromRole(role, catalog),
  );

  const isEdit = role !== null;
  const saving = createRole.isPending || updateRole.isPending;

  const setDraftValue = (key: string, value: Decimal | null | boolean) => {
    setDraft((prev) => {
      const next = new Map(prev);
      next.set(key, value);
      return next;
    });
  };

  const buildEntitlements = (): Record<string, string | boolean> => {
    const out: Record<string, string | boolean> = {};
    for (const entry of catalog) {
      const value = draft.get(entry.key);
      if (entry.type === 'decimal') {
        // Null = key omitted → the catalog floor applies (genuine absence).
        if (value instanceof Decimal) out[entry.key] = serializeDecimal(value);
      } else if (value === true) {
        out[entry.key] = true;
      }
    }
    return out;
  };

  const handleSave = async () => {
    const entitlements = buildEntitlements();
    const trimmedName = name.trim();
    const trimmedLabel = label.trim();
    if (!isEdit && !ROLE_NAME_PATTERN.test(trimmedName)) {
      dialog.error(t('admin.roleNameFormat'));
      return;
    }
    try {
      if (isEdit) {
        await updateRole.mutateAsync({
          id: role.id,
          // Explicit null CLEARS the stored label (PUT-replace) — clearing
          // must never be expressed by omission (omit-≠-clear convention).
          label: trimmedLabel ? trimmedLabel : null,
          entitlements,
        });
      } else {
        await createRole.mutateAsync({
          name: trimmedName,
          ...(trimmedLabel ? { label: trimmedLabel } : {}),
          entitlements,
        });
      }
      onClose();
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="admin-role-name">{t('admin.roleName')}</Label>
          <Input
            id="admin-role-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={isEdit}
            maxLength={ROLE_NAME_MAX}
            placeholder={t('admin.roleNamePlaceholder')}
          />
          <p className="text-xs text-fg-muted">
            {isEdit ? t('admin.roleNameImmutable') : t('admin.roleNameFormat')}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="admin-role-label">{t('admin.roleLabel')}</Label>
          <Input
            id="admin-role-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={ROLE_LABEL_MAX}
            placeholder={t('admin.roleLabelPlaceholder')}
          />
        </div>

        <div className="space-y-3">
          <div className="text-sm font-medium text-fg">
            {t('admin.entitlements')}
          </div>
          {catalog.map((entry) => {
            const value = draft.get(entry.key);
            return (
              <div
                key={entry.key}
                className="flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm text-fg">
                    {entitlementLabel(t, entry.key)}
                  </div>
                  <div className="text-xs text-fg-muted font-mono truncate">
                    {entry.key}
                  </div>
                </div>
                {entry.type === 'decimal' ? (
                  <DecimalInput
                    value={value instanceof Decimal ? value : null}
                    onChange={(v) => setDraftValue(entry.key, v)}
                    placeholder={t('admin.floorPlaceholder', {
                      value: String(entry.default),
                    })}
                    className="w-32"
                    aria-label={entitlementLabel(t, entry.key)}
                  />
                ) : (
                  <Switch
                    checked={value === true}
                    onCheckedChange={(checked) =>
                      setDraftValue(entry.key, checked)
                    }
                    aria-label={entitlementLabel(t, entry.key)}
                  />
                )}
              </div>
            );
          })}
          <p className="text-xs text-fg-muted">{t('admin.floorHint')}</p>
        </div>
      </div>

      <DialogFooter>
        <Button variant="neutral" onClick={onClose} disabled={saving}>
          {t('common.cancel')}
        </Button>
        <Button
          onClick={handleSave}
          disabled={saving || (!isEdit && !name.trim())}
        >
          {isEdit ? t('common.save') : t('admin.createRole')}
        </Button>
      </DialogFooter>
    </>
  );
}

export function RoleFormDialog({
  open,
  onClose,
  role,
  catalog,
}: RoleFormDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {role !== null
              ? t('admin.editRoleTitle', { role: role.label ?? role.name })
              : t('admin.createRoleTitle')}
          </DialogTitle>
        </DialogHeader>
        <RoleFormBody role={role} catalog={catalog} onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
