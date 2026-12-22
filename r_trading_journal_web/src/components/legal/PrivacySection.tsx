import { useTranslation } from 'react-i18next';
import { LEGAL_NAMESPACE } from '../../i18n/legal';
import { PRIVACY_ANCHOR } from './legalMeta';
import { Bullets, Callout, Heading, P, SubHeading } from './prose';
import { ContactText } from './ContactText';

/**
 * The privacy policy. Every factual claim here was checked against the code
 * that makes it true — the processor list against the backend's outbound
 * hosts, the retention periods against the cleanup crons and backup script,
 * the cookie and local-storage lists against what the app actually writes.
 * If any of those change, this text has to change with them.
 */
export function PrivacySection() {
  const { t } = useTranslation(LEGAL_NAMESPACE);

  return (
    <section id={PRIVACY_ANCHOR} className="scroll-mt-20">
      <h2 className="text-2xl font-bold text-fg">{t('privacy.title')}</h2>

      <P>{t('privacy.intro.p1')}</P>
      <ContactText i18nKey="privacy.intro.p2" />
      <P>{t('privacy.intro.p3')}</P>

      <Heading>{t('privacy.collect.title')}</Heading>
      <P>{t('privacy.collect.lead')}</P>
      <SubHeading>{t('privacy.collect.accountTitle')}</SubHeading>
      <P>{t('privacy.collect.accountBody')}</P>
      <SubHeading>{t('privacy.collect.portfolioTitle')}</SubHeading>
      <P>{t('privacy.collect.portfolioBody')}</P>
      <SubHeading>{t('privacy.collect.importTitle')}</SubHeading>
      <P>{t('privacy.collect.importBody')}</P>
      <SubHeading>{t('privacy.collect.brokerSyncTitle')}</SubHeading>
      <P>{t('privacy.collect.brokerSyncBody')}</P>
      <SubHeading>{t('privacy.collect.supportTitle')}</SubHeading>
      <P>{t('privacy.collect.supportBody')}</P>
      <SubHeading>{t('privacy.collect.securityTitle')}</SubHeading>
      <P>{t('privacy.collect.securityBody')}</P>
      <SubHeading>{t('privacy.collect.notCollectedTitle')}</SubHeading>
      <P>{t('privacy.collect.notCollectedBody')}</P>

      <Heading>{t('privacy.cookies.title')}</Heading>
      <P>{t('privacy.cookies.p1')}</P>
      <P>{t('privacy.cookies.p2')}</P>

      <Heading>{t('privacy.sharing.title')}</Heading>
      <P>{t('privacy.sharing.lead')}</P>
      <SubHeading>{t('privacy.sharing.hostingTitle')}</SubHeading>
      <P>{t('privacy.sharing.hostingBody')}</P>
      <SubHeading>{t('privacy.sharing.emailTitle')}</SubHeading>
      <P>{t('privacy.sharing.emailBody')}</P>
      <SubHeading>{t('privacy.sharing.authTitle')}</SubHeading>
      <P>{t('privacy.sharing.authBody')}</P>
      <SubHeading>{t('privacy.sharing.aiTitle')}</SubHeading>
      {/* Called out rather than buried in a list: this is the one path where
          content a user uploaded leaves the service entirely, and it is opt-in
          per import, so they can avoid it once they know. */}
      <Callout>{t('privacy.sharing.aiBody')}</Callout>
      <SubHeading>{t('privacy.sharing.marketTitle')}</SubHeading>
      <P>{t('privacy.sharing.marketBody')}</P>
      <SubHeading>{t('privacy.sharing.brokerSyncTitle')}</SubHeading>
      <P>{t('privacy.sharing.brokerSyncBody')}</P>
      <SubHeading>{t('privacy.sharing.legalTitle')}</SubHeading>
      <P>{t('privacy.sharing.legalBody')}</P>

      <Heading>{t('privacy.retention.title')}</Heading>
      <P>{t('privacy.retention.p1')}</P>
      <P>{t('privacy.retention.p2')}</P>
      <P>{t('privacy.retention.p3')}</P>
      <P>{t('privacy.retention.p4')}</P>

      <Heading>{t('privacy.security.title')}</Heading>
      <P>{t('privacy.security.p1')}</P>
      <ContactText i18nKey="privacy.security.p2" />

      <Heading>{t('privacy.rights.title')}</Heading>
      <P>{t('privacy.rights.lead')}</P>
      <Bullets>
        <li>{t('privacy.rights.access')}</li>
        <li>{t('privacy.rights.correct')}</li>
        <li>{t('privacy.rights.erase')}</li>
        <li>{t('privacy.rights.portability')}</li>
        <li>{t('privacy.rights.object')}</li>
        <li>{t('privacy.rights.complain')}</li>
      </Bullets>
      <ContactText i18nKey="privacy.rights.howTo" />

      <Heading>{t('privacy.deletion.title')}</Heading>
      <ContactText i18nKey="privacy.deletion.p1" />
      <P>{t('privacy.deletion.p2')}</P>

      <Heading>{t('privacy.children.title')}</Heading>
      <P>{t('privacy.children.p1')}</P>

      <Heading>{t('privacy.changes.title')}</Heading>
      <P>{t('privacy.changes.p1')}</P>
    </section>
  );
}
