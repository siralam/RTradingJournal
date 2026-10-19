// Locale definitions live in common/locale.ts (shared by mail + in-app
// notifications). Re-exported here so existing mail-template imports keep their
// local path; new consumers should import from '../../common/locale' directly.
export {
  SUPPORTED_LOCALES,
  DEFAULT_LOCALE,
  resolveLocale,
  type Locale,
} from '../../common/locale';
