import {useId} from 'react';
import {LOCALES, LOCALE_NAMES} from './i18n';
import {useI18n} from './LocaleContext';

// Cat head cut from a film frame: ears on top, eye slits, a sprocket strip
// along the base. Drawn in currentColor so it follows the light/dark theme.
export const NEKO_HEAD_PATH = 'M5 13.5 7.6 4.9c.25-.85.9-1 1.5-.45L13.6 8.8h4.8l4.5-4.35c.6-.55 1.25-.4 1.5.45L27 13.5v10c0 2-1.5 3.5-3.5 3.5h-15C6.5 27 5 25.5 5 23.5Z';

export function NekoMark({size = 24, className, label}: {size?: number; className?: string; label?: string}) {
  const mask = 'neko-mark-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" fill="currentColor"
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <mask id={mask}>
        <path d={NEKO_HEAD_PATH} fill="#fff" />
        <rect x="10" y="14.4" width="4" height="1.9" rx=".95" fill="#000" />
        <rect x="18" y="14.4" width="4" height="1.9" rx=".95" fill="#000" />
        <rect x="5" y="19.4" width="22" height=".9" fill="#000" />
        {[8.4, 12.6, 17.2, 21.4].map((x) => <rect key={x} x={x} y="21.7" width="2.2" height="2.2" rx=".5" fill="#000" />)}
      </mask>
      <rect width="32" height="32" mask={`url(#${mask})`} />
    </svg>
  );
}

export function Wordmark({className}: {className?: string}) {
  return <span className={'brand-wordmark' + (className ? ' ' + className : '')} translate="no"><b>Neko</b> Studio</span>;
}

export function LanguageSwitch() {
  const {locale, setLocale, t} = useI18n();
  return (
    <div className="language-switch" role="group" aria-label={t('language.label')}>
      {LOCALES.map((option) => (
        <button key={option} type="button" lang={option} aria-pressed={locale === option}
          aria-label={LOCALE_NAMES[option].name} title={LOCALE_NAMES[option].name} onClick={() => setLocale(option)}>
          {LOCALE_NAMES[option].short}
        </button>
      ))}
    </div>
  );
}
