import { describe, expect, it } from 'vitest';
import { LANGUAGES, TRANSLATIONS, matchLanguage, translate, type MessageKey } from './i18n.js';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('translations', () => {
  const englishKeys = Object.keys(TRANSLATIONS.en) as MessageKey[];

  it('has every key, with the same placeholders, in every language', () => {
    for (const { code } of LANGUAGES) {
      const dict = TRANSLATIONS[code];
      expect(Object.keys(dict).sort()).toEqual([...englishKeys].sort());
      for (const key of englishKeys) {
        expect(dict[key].trim().length, `${code} ${key}`).toBeGreaterThan(0);
        expect(placeholders(dict[key]), `${code} ${key}`).toEqual(placeholders(TRANSLATIONS.en[key]));
      }
    }
  });

  it('fills placeholders and leaves unknown ones alone', () => {
    expect(translate('en', 'onboard.step', { n: 2 })).toBe('Step 2 of 3');
    expect(translate('de', 'onboard.step', { n: 2 })).toBe('Schritt 2 von 3');
    expect(translate('en', 'onboard.step')).toBe('Step {n} of 3');
  });

  it('matches browser locales to a supported language', () => {
    expect(matchLanguage(['pt-BR', 'en-US'])).toBe('pt');
    expect(matchLanguage(['ja-JP', 'fr-CA'])).toBe('fr');
    expect(matchLanguage(['ja-JP'])).toBe('en');
    expect(matchLanguage(undefined)).toBe('en');
  });
});
