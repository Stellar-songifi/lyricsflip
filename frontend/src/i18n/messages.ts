import enMessages from '../../messages/en.json';
import frMessages from '../../messages/fr.json';
import {
  defaultLocale,
  isLocale,
  localeCookieName,
  type Locale,
} from './config';

export type Messages = typeof enMessages;

/**
 * Reads the locale chosen in the switcher from the `NEXT_LOCALE` cookie in the
 * browser. For non-React code (toasts, transaction helpers) that cannot call
 * `useLocale`. Falls back to the default locale outside the browser.
 */
export function getClientLocale(): Locale {
  if (typeof document === 'undefined') return defaultLocale;
  const match = document.cookie.match(
    new RegExp(`(?:^|; )${localeCookieName}=([^;]*)`),
  );
  const value = match ? decodeURIComponent(match[1]) : undefined;
  return isLocale(value) ? value : defaultLocale;
}

/**
 * Messages for a locale. `messages/{en,fr}.json` live at the frontend root
 * (next-intl's default location) so the CI check can diff their keys.
 */
export function getMessagesForLocale(locale: Locale): Messages {
  return locale === 'fr' ? frMessages : enMessages;
}
