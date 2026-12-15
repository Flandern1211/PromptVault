/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import en from '../../locales/en.json';
import fr from '../../locales/fr.json';
import es from '../../locales/es.json';
import de from '../../locales/de.json';

const locales = { en, fr, es, de };
const templates = 'src/web/templates';
const templateKeys = new Set<string>();

for (const file of readdirSync(templates, { recursive: true, encoding: 'utf8' })) {
  if (!file.endsWith('.html')) continue;
  const source = readFileSync(join(templates, file), 'utf8');
  for (const [, key] of source.matchAll(/\bdata-i18n(?:-[\w-]+)?="(?:\[[^"\]]+\])?([\w.]+)"/g)) {
    if (key) templateKeys.add(key);
  }
}

const runtimeKeys = [
  'admin.users.system',
  'admin.users.roleUser',
  'admin.users.pageInfo',
  'auth.profile.unknownDevice',
  'auth.profile.unknownBrowser',
  'auth.profile.unknownOS',
  'emptyStates.noSearchResults.titleWithQuery',
  'version.diffOld',
  'version.diffNew',
];

describe('UI locale coverage', () => {
  it.each(Object.entries(locales))(
    'resolves template and runtime keys in %s without fallback',
    async (lng, translation) => {
      const i18n = i18next.createInstance();
      await i18n.init({ lng, fallbackLng: false, resources: { [lng]: { translation } } });

      expect([...templateKeys, ...runtimeKeys].filter((key) => !i18n.exists(key))).toEqual([]);
      for (const [group, entries] of Object.entries(en.emptyStates)) {
        for (const key of Object.keys(entries)) {
          expect(i18n.exists(`emptyStates.${group}.${key}`)).toBe(true);
        }
      }

      for (const key of ['resultsCount', 'resultsCountWithTotal']) {
        const categories = new Intl.PluralRules(lng).resolvedOptions().pluralCategories;
        for (const category of categories) {
          expect(i18n.exists(`search.${key}_${category}`)).toBe(true);
        }
      }
    }
  );

  it.each(Object.entries(locales))(
    'defines every plural family in %s for each of its plural categories',
    async (lng, translation) => {
      const i18n = i18next.createInstance();
      await i18n.init({ lng, fallbackLng: false, resources: { [lng]: { translation } } });
      const rules = new Intl.PluralRules(lng);
      // One count per category, found by scanning (1e6 is "many" in French and Spanish).
      const samples = new Map<string, number>();
      for (const count of [0, 1, 2, 3, 5, 11, 21, 100, 1_000_000, 1_000_000_000]) {
        const category = rules.select(count);
        if (!samples.has(category)) samples.set(category, count);
      }

      const families: string[] = [];
      const collect = (node: Record<string, unknown>, path: string[]): void => {
        for (const [key, value] of Object.entries(node)) {
          if (value && typeof value === 'object')
            collect(value as Record<string, unknown>, [...path, key]);
          else if (key.endsWith('_one')) families.push([...path, key.slice(0, -4)].join('.'));
        }
      };
      collect(en, []);
      expect(families.length).toBeGreaterThan(10);

      const unresolved: string[] = [];
      for (const family of families) {
        for (const category of rules.resolvedOptions().pluralCategories) {
          const count = samples.get(category);
          if (count === undefined) continue;
          // A plain `family` key is a valid fallback for categories without a suffix key.
          if (i18n.t(family, { count }) === family) unresolved.push(`${family}_${category}`);
        }
      }
      expect(unresolved).toEqual([]);
    }
  );

  it('uses the French plural in both result counts', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'fr', fallbackLng: false, resources: { fr: { translation: fr } } });

    expect(i18n.t('search.resultsCount', { count: 1 })).toBe('Affichage de 1 prompt');
    expect(i18n.t('search.resultsCount', { count: 14 })).toBe('Affichage de 14 prompts');
    expect(i18n.t('search.resultsCountWithTotal', { count: 14, total: 28 })).toBe(
      'Affichage de 14 sur 28 prompts'
    );
  });
});
