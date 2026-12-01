import { describe, expect, it } from 'vitest';
import catalog from '$lib/tools/data/messages.json';

const locales = Object.keys(catalog);
const reference = Object.keys((catalog as Record<string, Record<string, string>>).en).sort();

describe('data studio message catalog', () => {
  it('ships all seven locales', () => {
    expect(locales.sort()).toEqual(['de', 'en', 'ja', 'ko', 'nl', 'sv', 'zh']);
  });

  it('has the same key set in every locale', () => {
    for (const locale of locales) {
      const table = (catalog as Record<string, Record<string, string>>)[locale];
      expect(Object.keys(table).sort(), locale).toEqual(reference);
    }
  });

  it('has no empty message and matching placeholders', () => {
    const en = (catalog as Record<string, Record<string, string>>).en;
    const placeholders = (text: string): string[] => (text.match(/\{(\w+)\}/g) ?? []).sort();
    for (const locale of locales) {
      const table = (catalog as Record<string, Record<string, string>>)[locale];
      for (const key of reference) {
        expect(table[key].trim().length, `${locale}.${key}`).toBeGreaterThan(0);
        expect(placeholders(table[key]), `${locale}.${key}`).toEqual(placeholders(en[key]));
      }
    }
  });
});
