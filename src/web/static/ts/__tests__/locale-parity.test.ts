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
import zhCN from '../../locales/zh-CN.json';

const locales = { en, fr, es, de, 'zh-CN': zhCN };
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
  'auth.login.rateLimitedSeconds',
  'auth.login.rateLimitedMinutes',
  'auth.login.rateLimitedMinutesSeconds',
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

  it('uses the French plural in both result counts', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'fr', fallbackLng: false, resources: { fr: { translation: fr } } });

    expect(i18n.t('search.resultsCount', { count: 1 })).toBe('Affichage de 1 prompt');
    expect(i18n.t('search.resultsCount', { count: 14 })).toBe('Affichage de 14 prompts');
    expect(i18n.t('search.resultsCountWithTotal', { count: 14, total: 28 })).toBe(
      'Affichage de 14 sur 28 prompts'
    );
  });

  it.each(Object.entries(locales))(
    'interpolates the login rate-limit wait in %s',
    async (lng, translation) => {
      const i18n = i18next.createInstance();
      await i18n.init({ lng, fallbackLng: false, resources: { [lng]: { translation } } });

      const seconds = i18n.t('auth.login.rateLimitedSeconds', { seconds: 45 });
      expect(seconds).toContain('45');
      expect(seconds).not.toContain('{{seconds}}');

      const minutes = i18n.t('auth.login.rateLimitedMinutes', { minutes: 5 });
      expect(minutes).toContain('5');
      expect(minutes).not.toContain('{{minutes}}');

      const minutesSeconds = i18n.t('auth.login.rateLimitedMinutesSeconds', {
        minutes: 4,
        seconds: 20,
      });
      expect(minutesSeconds).toContain('4');
      expect(minutesSeconds).toContain('20');
      expect(minutesSeconds).not.toContain('{{minutes}}');
      expect(minutesSeconds).not.toContain('{{seconds}}');
    }
  );
});
