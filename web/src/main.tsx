// First: account mode must patch fetch and storage before any other module runs.
import './accountBoot';
import {createRoot} from 'react-dom/client';
import App from './App';
import './styles.css';
import './wordmark.css';
import {applyTheme, resolveTheme, THEME_STORAGE_KEY} from './theme';
import {applyLocale, LOCALE_STORAGE_KEY, resolveLocale} from './i18n';
import {LocaleProvider} from './LocaleContext';

let storedTheme: string | null = null;
try {
  storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
} catch {
  // Local storage can be unavailable in hardened browser contexts.
}
applyTheme(resolveTheme(storedTheme, window.matchMedia('(prefers-color-scheme: dark)').matches));

let storedLocale: string | null = null;
try {
  storedLocale = window.localStorage.getItem(LOCALE_STORAGE_KEY);
} catch {
  // Fall back to English when storage is unavailable.
}
const locale = resolveLocale(storedLocale);
applyLocale(locale);

createRoot(document.getElementById('root')!).render(<LocaleProvider initial={locale}><App /></LocaleProvider>);
