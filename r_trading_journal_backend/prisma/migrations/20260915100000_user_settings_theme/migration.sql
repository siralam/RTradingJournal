-- The user's chosen colour theme for the web app: 'light' or 'dark'.
--
-- NULL means "the user has not chosen". The web app shows light mode for
-- NULL today. Keeping "not chosen" separate from an explicit 'light' leaves
-- room to make NULL mean "follow the device setting" later, without
-- guessing which existing users picked light on purpose.
--
-- Nullable with no default: a catalog-only change, no table rewrite.
ALTER TABLE "UserSettings" ADD COLUMN "theme" TEXT;
