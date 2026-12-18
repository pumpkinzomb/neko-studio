import {createContext, useContext, useEffect, useMemo, useState, type ReactNode} from 'react';
import {applyLocale, DEFAULT_LOCALE, LOCALE_STORAGE_KEY, translator, type Locale, type Translate} from './i18n';

type LocaleState = {locale: Locale; setLocale: (locale: Locale) => void; t: Translate};

const LocaleContext = createContext<LocaleState>({locale: DEFAULT_LOCALE, setLocale: () => undefined, t: translator(DEFAULT_LOCALE)});

export function LocaleProvider({initial, children}: {initial: Locale; children: ReactNode}) {
  const [locale, setLocale] = useState<Locale>(initial);
  useEffect(() => {
    applyLocale(locale);
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // The language still switches when persistence is unavailable.
    }
  }, [locale]);
  const value = useMemo(() => ({locale, setLocale, t: translator(locale)}), [locale]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useI18n() {
  return useContext(LocaleContext);
}
