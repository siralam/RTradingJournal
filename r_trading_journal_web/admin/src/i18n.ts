import i18n from '@/i18n';

import adminEn from './locales/en.json';
import adminZhTW from './locales/zh-TW.json';

// The admin app rides the shared i18n singleton (same language detection,
// storage key, and shared namespaces like `common.*`) and layers its own
// `admin.*` bundle on top. The admin strings were moved OUT of the shared
// locale files so the user bundle never ships them (ADR-52).
i18n.addResourceBundle('en', 'translation', { admin: adminEn }, true, true);
i18n.addResourceBundle(
  'zh-TW',
  'translation',
  { admin: adminZhTW },
  true,
  true,
);

export default i18n;
