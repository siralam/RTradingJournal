import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, ShieldOff, Trash2 } from 'lucide-react';
import { AdminRole } from '../types';
import {
  useAdminRoles,
  useDeleteAdminRole,
  useEntitlementCatalog,
} from '../useAdmin';
import { Button } from '@/components/ds-primitives/button';
import { Badge } from '@/components/ds-primitives/badge';
import { Card } from '@/components/ds';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/EmptyState';
import { errorReferenceCode } from '@/utils/api';
import { useDialog } from '@/components/DialogProvider';
import { RoleFormDialog } from './RoleFormDialog';
import { entitlementLabel } from './entitlementLabel';

/** The admin role is undeletable server-side; the UI disables it upfront. */
const ADMIN_ROLE_NAME = 'admin';

function EntitlementSummary({ role }: { role: AdminRole }) {
  const { t } = useTranslation();
  // A stored boolean `false` composes identically to absent (OR rule) — hide
  // it so the badge never reads as an enabled ability.
  const entries = Object.entries(role.entitlements).filter(
    ([, value]) => value !== false,
  );
  if (entries.length === 0) {
    return (
      <span className="text-xs text-fg-muted">{t('admin.noEntitlements')}</span>
    );
  }
  return (
    <div className="flex flex-wrap gap-1">
      {entries.map(([key, value]) => (
        <Badge key={key} variant="outline" className="font-normal">
          {entitlementLabel(t, key)}
          {typeof value === 'string' ? `: ${value}` : ''}
        </Badge>
      ))}
    </div>
  );
}

export function RolesTab() {
  const { t } = useTranslation();
  const dialog = useDialog();

  const rolesQuery = useAdminRoles(true);
  const catalogQuery = useEntitlementCatalog(true);
  const deleteRole = useDeleteAdminRole();

  const [formOpen, setFormOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<AdminRole | null>(null);

  const openCreate = () => {
    setEditingRole(null);
    setFormOpen(true);
  };
  const openEdit = (role: AdminRole) => {
    setEditingRole(role);
    setFormOpen(true);
  };

  const handleDelete = async (role: AdminRole) => {
    const confirmed = await dialog.confirm(
      t('admin.deleteRoleConfirm', { role: role.label ?? role.name }),
    );
    if (!confirmed) return;
    try {
      await deleteRole.mutateAsync(role.id);
    } catch {
      dialog.error(t('admin.actionFailed'));
    }
  };

  const roles = rolesQuery.data ?? [];
  // Create AND Edit both need the catalog (the editor is generated from it) —
  // gate them together so a failed catalog load never leaves a dead button.
  const editorReady = !!catalogQuery.data;

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" onClick={openCreate} disabled={!editorReady}>
          <Plus className="w-4 h-4 mr-1.5" />
          {t('admin.createRole')}
        </Button>
      </div>

      {catalogQuery.isError && (
        <ErrorState
          inTable
          description={t('admin.catalogLoadFailed')}
          onRetry={() => catalogQuery.refetch()}
          code={errorReferenceCode(catalogQuery.error)}
        />
      )}

      {rolesQuery.isError ? (
        <ErrorState
          onRetry={() => rolesQuery.refetch()}
          code={errorReferenceCode(rolesQuery.error)}
        />
      ) : rolesQuery.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div
              key={i}
              className="h-14 rounded-lg bg-surface-sunken animate-pulse"
            />
          ))}
        </div>
      ) : roles.length === 0 ? (
        <EmptyState
          icon={ShieldOff}
          title={t('admin.noRolesTitle')}
          description={t('admin.noRolesDesc')}
        />
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block">
            <table className="ds-table">
              <thead>
                <tr>
                  <th style={{ width: 180 }}>{t('admin.colRole')}</th>
                  <th>{t('admin.colEntitlements')}</th>
                  <th style={{ width: 96 }} aria-label={t('common.actions')} />
                </tr>
              </thead>
              <tbody>
                {roles.map((role) => (
                  <tr key={role.id}>
                    <td>
                      <div className="font-medium text-fg">
                        {role.label ?? role.name}
                      </div>
                      <div className="text-xs text-fg-muted font-mono">
                        {role.name}
                      </div>
                    </td>
                    <td>
                      <EntitlementSummary role={role} />
                    </td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => openEdit(role)}
                          disabled={!editorReady}
                          aria-label={t('admin.editRole')}
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDelete(role)}
                          disabled={
                            role.name === ADMIN_ROLE_NAME ||
                            deleteRole.isPending
                          }
                          aria-label={t('admin.deleteRole')}
                          className="text-fg-muted hover:text-destructive"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2">
            {roles.map((role) => (
              <Card key={role.id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-fg truncate">
                      {role.label ?? role.name}
                    </div>
                    <div className="text-xs text-fg-muted font-mono">
                      {role.name}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => openEdit(role)}
                      disabled={!editorReady}
                      aria-label={t('admin.editRole')}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(role)}
                      disabled={
                        role.name === ADMIN_ROLE_NAME || deleteRole.isPending
                      }
                      aria-label={t('admin.deleteRole')}
                      className="text-fg-muted hover:text-destructive"
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
                <div className="mt-2">
                  <EntitlementSummary role={role} />
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      {catalogQuery.data && (
        <RoleFormDialog
          open={formOpen}
          onClose={() => setFormOpen(false)}
          role={editingRole}
          catalog={catalogQuery.data}
        />
      )}
    </div>
  );
}
