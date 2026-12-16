import { useCallback, useEffect, useState } from 'react';
import {
  LANGUAGE_CHANGED_EVENT,
  LANGUAGE_STORAGE_KEY,
  getStoredLanguage,
  isLanguageCode,
  setStoredLanguage,
  translate,
  type LanguageCode,
  type MessageKey,
} from '@lichessreview/review-core';

export type TFunction = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Current interface language, kept in step across pages and tabs. */
export function useI18n(): { language: LanguageCode; setLanguage: (code: LanguageCode) => void; t: TFunction } {
  const [language, setLanguageState] = useState<LanguageCode>(() => getStoredLanguage());

  useEffect(() => {
    const onChange = (e: Event) => {
      const code = (e as CustomEvent).detail;
      if (isLanguageCode(code)) setLanguageState(code);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LANGUAGE_STORAGE_KEY && isLanguageCode(e.newValue)) setLanguageState(e.newValue);
    };
    window.addEventListener(LANGUAGE_CHANGED_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LANGUAGE_CHANGED_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((code: LanguageCode) => {
    setStoredLanguage(code);
    setLanguageState(code);
  }, []);

  const t = useCallback<TFunction>((key, params) => translate(language, key, params), [language]);
  return { language, setLanguage, t };
}
