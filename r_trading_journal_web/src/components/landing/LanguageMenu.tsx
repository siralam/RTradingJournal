import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  LANGUAGE_NAMES,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
} from '../../i18n';
import { applyLanguagePreference } from '../../utils/language';

function isSupported(language: string): language is SupportedLanguage {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(language);
}

/**
 * The front page's language picker. A menu (not a two-way switch) so more
 * languages can be added to `SUPPORTED_LANGUAGES` without a redesign.
 *
 * A pick is saved on this device; after the visitor signs up it is copied
 * to their new account (see `src/utils/devicePreferences.ts`).
 */
export function LanguageMenu() {
  const { t, i18n } = useTranslation();
  const current = isSupported(i18n.language) ? i18n.language : null;
  const label = t('landing.language');
  const currentName = current ? LANGUAGE_NAMES[current].name : i18n.language;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className="lp-icobtn lp-lang"
        aria-label={`${label}: ${currentName}`}
      >
        <Globe size={16} aria-hidden="true" />
        <span>{current ? LANGUAGE_NAMES[current].short : i18n.language}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="lp-menu"
          align="end"
          sideOffset={6}
          aria-label={label}
        >
          <DropdownMenu.RadioGroup
            value={current ?? ''}
            onValueChange={(language) => {
              void applyLanguagePreference(language);
            }}
          >
            {SUPPORTED_LANGUAGES.map((language) => (
              <DropdownMenu.RadioItem
                key={language}
                value={language}
                className="lp-menu-item"
                lang={language}
              >
                <span>{LANGUAGE_NAMES[language].name}</span>
                <DropdownMenu.ItemIndicator>
                  <Check size={14} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
