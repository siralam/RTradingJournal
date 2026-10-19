import { Trans } from 'react-i18next';
import { LEGAL_NAMESPACE } from '../../i18n/legal';
import { LEGAL_CONTACT_EMAIL } from './legalMeta';
import { P } from './prose';

/**
 * A policy paragraph that names the contact address.
 *
 * The address is a `mailto:` link rather than plain text: it is how a reader
 * exercises an erasure or access request, and this page is reachable from a
 * phone footer, where plain text means transcribing an address by hand.
 */
export function ContactText({ i18nKey }: { i18nKey: string }) {
  return (
    <P>
      <Trans
        i18nKey={i18nKey}
        ns={LEGAL_NAMESPACE}
        values={{ contactEmail: LEGAL_CONTACT_EMAIL }}
        components={{
          mail: (
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}`}
              className="text-primary underline"
            />
          ),
        }}
      />
    </P>
  );
}
