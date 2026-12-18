import {useId} from 'react';
import {ChevronDown, Moon, Sun, type LucideIcon} from 'lucide-react';
import {isLocale, LOCALE_NAMES, LOCALES} from './i18n';
import {useI18n} from './LocaleContext';
import type {Theme} from './theme';

const THEMES: Array<{value: Theme; icon: LucideIcon}> = [
  {value: 'light', icon: Sun},
  {value: 'dark', icon: Moon},
];

/**
 * Browser-local preferences. Rendered on its own, above the provider config,
 * so it works while that config is loading, unavailable or unsaved.
 */
export function GeneralSettings({theme, onTheme}: {theme: Theme; onTheme: (theme: Theme) => void}) {
  const {locale, setLocale, t} = useI18n();
  const id = useId();
  const languageId = id + '-language';
  const themeName = id + '-theme';
  return (
    <section className="config-section general-settings" aria-labelledby={id + '-title'}>
      <header>
        <h2 id={id + '-title'}>{t('settings.general')}</h2>
        <p>{t('settings.general.description')}</p>
      </header>
      <div className="config-fields">
        <label htmlFor={languageId}>
          <span>{t('language.label')}</span>
          <span className="settings-select">
            <select id={languageId} value={locale} onChange={(event) => isLocale(event.target.value) && setLocale(event.target.value)}>
              {LOCALES.map((option) => <option key={option} value={option} lang={option}>{LOCALE_NAMES[option].name}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </span>
        </label>
        <fieldset className="settings-segmented">
          <legend>{t('theme.label')}</legend>
          <div>
            {THEMES.map(({value, icon: Icon}) => (
              <label key={value}>
                <input type="radio" name={themeName} value={value} checked={theme === value} onChange={() => onTheme(value)} />
                <Icon size={14} aria-hidden="true" />
                <span className="settings-choice">{t(value === 'dark' ? 'theme.dark' : 'theme.light')}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </section>
  );
}
