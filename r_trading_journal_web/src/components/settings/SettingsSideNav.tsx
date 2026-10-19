import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { SETTINGS_SECTIONS } from './sections';

export function SettingsSideNav() {
  const { t } = useTranslation();
  return (
    <aside className="hidden md:flex flex-col gap-1.5 sticky top-[88px] self-start">
      {SETTINGS_SECTIONS.map((group, gi) => (
        <div key={group.labelKey} className={gi > 0 ? 'mt-3.5' : ''}>
          <div className="px-2.5 pb-1.5 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-fg-muted">
            {t(group.labelKey)}
          </div>
          <div className="flex flex-col gap-px">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.id}
                  to={item.path}
                  end
                  className={({ isActive }) =>
                    [
                      'flex items-center gap-2.5 w-full px-2.5 py-1.5 rounded-md text-[13px] transition-colors',
                      isActive
                        ? 'bg-primary-soft text-primary font-semibold'
                        : 'text-fg-muted hover:bg-surface-sunken hover:text-fg',
                    ].join(' ')
                  }
                >
                  <span className="inline-flex w-[18px] h-[18px] items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </span>
                  <span>{t(item.labelKey)}</span>
                </NavLink>
              );
            })}
          </div>
        </div>
      ))}
    </aside>
  );
}
