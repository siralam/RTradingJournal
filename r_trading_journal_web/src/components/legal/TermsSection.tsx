import { useTranslation } from 'react-i18next';
import { LEGAL_NAMESPACE } from '../../i18n/legal';
import { TERMS_ANCHOR } from './legalMeta';
import { Bullets, Callout, Heading, P } from './prose';
import { ContactText } from './ContactText';

/**
 * The terms of service. The clauses that actually matter for a trading
 * journal are the ones about advice and accuracy: the app computes NAV, XIRR,
 * TWRR and benchmark comparisons from user-entered data and third-party
 * prices, and a user acting on a wrong number is the realistic bad day.
 */
export function TermsSection() {
  const { t } = useTranslation(LEGAL_NAMESPACE);

  return (
    <section id={TERMS_ANCHOR} className="mt-16 scroll-mt-20">
      <h2 className="text-2xl font-bold text-fg">{t('terms.title')}</h2>

      <P>{t('terms.intro.p1')}</P>
      <P>{t('terms.intro.p2')}</P>
      <P>{t('terms.intro.p3')}</P>

      <Heading>{t('terms.stage.title')}</Heading>
      <P>{t('terms.stage.p1')}</P>
      <P>{t('terms.stage.p2')}</P>

      <Heading>{t('terms.notAdvice.title')}</Heading>
      {/* The single most important paragraph on the page for a tool that
          displays return figures people may act on. */}
      <Callout>{t('terms.notAdvice.p1')}</Callout>
      <P>{t('terms.notAdvice.p2')}</P>

      <Heading>{t('terms.accuracy.title')}</Heading>
      <P>{t('terms.accuracy.p1')}</P>
      <P>{t('terms.accuracy.p2')}</P>
      <P>{t('terms.accuracy.p3')}</P>

      <Heading>{t('terms.account.title')}</Heading>
      <ContactText i18nKey="terms.account.p1" />
      <P>{t('terms.account.p2')}</P>
      <P>{t('terms.account.p3')}</P>

      <Heading>{t('terms.acceptable.title')}</Heading>
      <P>{t('terms.acceptable.lead')}</P>
      <Bullets>
        <li>{t('terms.acceptable.i1')}</li>
        <li>{t('terms.acceptable.i2')}</li>
        <li>{t('terms.acceptable.i3')}</li>
        <li>{t('terms.acceptable.i4')}</li>
        <li>{t('terms.acceptable.i5')}</li>
      </Bullets>

      <Heading>{t('terms.content.title')}</Heading>
      <P>{t('terms.content.p1')}</P>
      <P>{t('terms.content.p2')}</P>
      <P>{t('terms.content.p3')}</P>

      <Heading>{t('terms.availability.title')}</Heading>
      <P>{t('terms.availability.p1')}</P>
      <P>{t('terms.availability.p2')}</P>

      <Heading>{t('terms.termination.title')}</Heading>
      <P>{t('terms.termination.p1')}</P>
      <P>{t('terms.termination.p2')}</P>

      <Heading>{t('terms.warranty.title')}</Heading>
      <P>{t('terms.warranty.p1')}</P>

      <Heading>{t('terms.liability.title')}</Heading>
      <P>{t('terms.liability.p1')}</P>
      <P>{t('terms.liability.p2')}</P>
      <P>{t('terms.liability.p3')}</P>

      <Heading>{t('terms.law.title')}</Heading>
      <P>{t('terms.law.p1')}</P>
      <P>{t('terms.law.p2')}</P>

      <Heading>{t('terms.changes.title')}</Heading>
      <P>{t('terms.changes.p1')}</P>

      <Heading>{t('terms.contact.title')}</Heading>
      <ContactText i18nKey="terms.contact.p1" />
    </section>
  );
}
