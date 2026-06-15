import type { LucideIcon } from 'lucide-react';
import { Briefcase, Check, FileSpreadsheet, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { BrandMark } from '../../ds';
import { DashboardGhost } from './DashboardGhost';
import { GetStartedCard, type GetStartedTone } from './GetStartedCard';

interface FirstRunCta {
  id: string;
  tone: GetStartedTone;
  icon: LucideIcon;
  title: string;
  description: string;
  meta: string[];
  /** Omitted for the AI card — not built yet, so it is a no-op (see below). */
  onClick?: () => void;
}

/**
 * Dashboard first-run / onboarding takeover — rendered in place of the KPI row
 * + performance chart + tag card when the portfolio has no transactions yet
 * (the call site gates on `metricsQuery.isSuccess && !metrics.hasTransactions`).
 * A welcome hero (brand eyebrow, headline, sub, reassurance) + three
 * equal-weight "get started" cards float over an `aria-hidden` blurred ghost of
 * the populated dashboard. See `API_CONTRACTS.md` (first-run takeover) and the
 * design `Dashboard First-Run.html`.
 */
export function FirstRunDashboard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const appName = t('app.name');

  // The three ways a brand-new user can populate their portfolio — equal
  // weight, no single "recommended" path.
  const ctas: FirstRunCta[] = [
    {
      id: 'position',
      tone: 'blue',
      icon: Briefcase,
      title: t('dashboard.firstRun.cardPositionTitle'),
      description: t('dashboard.firstRun.cardPositionDesc'),
      meta: [
        t('dashboard.firstRun.cardPositionMeta1'),
        t('dashboard.firstRun.cardPositionMeta2'),
      ],
      // Opens the add-position dialog on the Positions page (?action=add).
      onClick: () => navigate('/positions?action=add'),
    },
    {
      id: 'csv',
      tone: 'indigo',
      icon: FileSpreadsheet,
      title: t('dashboard.firstRun.cardCsvTitle'),
      description: t('dashboard.firstRun.cardCsvDesc'),
      meta: [
        t('dashboard.firstRun.cardCsvMeta1'),
        t('dashboard.firstRun.cardCsvMeta2'),
      ],
      onClick: () => navigate('/import'),
    },
    {
      id: 'ai',
      tone: 'purple',
      icon: Sparkles,
      title: t('dashboard.firstRun.cardAiTitle'),
      description: t('dashboard.firstRun.cardAiDesc'),
      meta: [
        t('dashboard.firstRun.cardAiMeta1'),
        t('dashboard.firstRun.cardAiMeta2'),
      ],
      // TODO(import-ai A1/A2): wire to the AI import route once it ships. Until
      // then this card is intentionally a no-op (renders identically, does not
      // navigate) — a deliberate product choice to keep the 3-card layout.
    },
  ];

  return (
    <div className="fr-stage" data-testid="first-run-dashboard">
      <DashboardGhost />
      <div className="fr-scrim" aria-hidden="true" />

      <div className="fr-hero">
        <div className="fr-hero-intro">
          <span className="fr-eyebrow">
            <span className="fr-mark">
              <BrandMark size={17} />
            </span>
            {t('dashboard.firstRun.eyebrow', { app: appName })}
          </span>
          <h1 className="fr-title">{t('dashboard.firstRun.headline')}</h1>
          <p className="fr-sub">
            {t('dashboard.firstRun.subhead', { app: appName })}
          </p>
          <span className="fr-reassure">
            <Check size={14} aria-hidden="true" />
            {t('dashboard.firstRun.reassure')}
          </span>
        </div>

        <div className="fr-cards">
          {ctas.map((cta) => (
            <GetStartedCard
              key={cta.id}
              tone={cta.tone}
              icon={cta.icon}
              title={cta.title}
              description={cta.description}
              meta={cta.meta}
              onClick={cta.onClick}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
