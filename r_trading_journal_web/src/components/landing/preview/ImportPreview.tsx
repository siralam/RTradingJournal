import { useTranslation } from 'react-i18next';
import { Monitor } from 'lucide-react';
import { DialogProvider } from '../../DialogProvider';
import { AiImportChat } from '../../import/AiImportChat';
import { DemoData } from '../demo/DemoData';
import { DEMO_IMPORT_SESSION_ID } from '../demo/demoImport';
import { getDemoAccount } from '../demo/demoLedger';
import { PreviewFrame, type PreviewWidths } from './PreviewFrame';
import { usePreviewScreenSize } from './previewScreenSize';

// Under 768px the app shows no import screen, so the picture shows only
// its chat, drawn about as wide as the chat is in the app (the preview
// table needs a computer's width to be readable).
const WIDTHS: PreviewWidths = {
  phone: 400,
  small: 560,
  tablet: 960,
  desktop: 1280,
};

// The picture shows the screen, not a page: it never leaves it.
const stay = () => {};

/**
 * The "Bring your spreadsheet" picture, from the app's own AI import
 * screen on the demo account: a broker's file was uploaded, the AI asked
 * one question, and the preview lists every trade of the account, ready to
 * confirm. On a phone it shows the chat only, with a note that importing
 * is done on a computer (as the app says on a phone).
 */
export function ImportPreview() {
  const { t } = useTranslation();
  const screenSize = usePreviewScreenSize();
  const chatOnly = screenSize === 'phone' || screenSize === 'small';
  const count = getDemoAccount().trades.length;

  return (
    <div className={`lp-import-preview${chatOnly ? ' is-chat-only' : ''}`}>
      <PreviewFrame
        label={t('landing.previewImport', { count })}
        widths={WIDTHS}
      >
        <DemoData>
          <DialogProvider>
            <div className={`bg-bg-page ${chatOnly ? 'p-4' : 'p-6'}`}>
              <AiImportChat
                sessionId={DEMO_IMPORT_SESSION_ID}
                onSessionCreated={stay}
                onSessionConflict={stay}
                onExit={stay}
              />
            </div>
          </DialogProvider>
        </DemoData>
      </PreviewFrame>
      {chatOnly && (
        <p className="lp-import-note">
          <Monitor size={16} aria-hidden="true" />
          {t('landing.importOnComputer')}
        </p>
      )}
    </div>
  );
}
