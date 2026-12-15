/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../locales/en.json';
import fr from '../../locales/fr.json';
import es from '../../locales/es.json';
import de from '../../locales/de.json';
import zhCN from '../../locales/zh-CN.json';

const locales: Record<string, unknown> = { en, fr, es, de, 'zh-CN': zhCN };
const shellMacro = readFileSync('src/web/templates/macros/app_shell.html', 'utf8');

function lookup(tree: unknown, key: string): unknown {
  return key
    .split('.')
    .reduce<unknown>(
      (node, part) =>
        node !== null && typeof node === 'object'
          ? (node as Record<string, unknown>)[part]
          : undefined,
      tree
    );
}

/**
 * Collect every i18n key the shell macro can render. Keys come from literal
 * `data-i18n="key"` / `data-i18n="[attr]key"` attributes, and from quoted dotted
 * keys passed to the link helpers (`_primary_link(..., 'nav.views.library', ...)`)
 * or used in a conditional `data-i18n="{{ 'a.b' if x else 'c.d' }}"`.
 */
function shellKeys(source: string): string[] {
  const keys = new Set<string>();
  for (const [, value] of source.matchAll(/\bdata-i18n="([^"]*)"/g)) {
    if (value && !value.includes('{{')) {
      const key = value.replace(/^\[[^\]]+\]/, '');
      if (key) keys.add(key);
    }
  }
  for (const [, key] of source.matchAll(/'((?:[a-z][\w]*)(?:\.[\w]+)+)'/g)) {
    if (key) keys.add(key);
  }
  return [...keys].sort();
}

describe('app shell i18n keys', () => {
  const keys = shellKeys(shellMacro);

  it('finds the keys used by the macro', () => {
    expect(keys.length).toBeGreaterThan(20);
    expect(keys).toEqual(
      expect.arrayContaining([
        'nav.views.library',
        'nav.views.sharedWithMe',
        'nav.settings',
        'nav.account',
        'nav.logout',
        'accessibility.labels.primaryNavigation',
      ])
    );
  });

  for (const [code, tree] of Object.entries(locales)) {
    it(`${code}.json defines every shell key as a non-empty string`, () => {
      const missing = keys.filter((key) => {
        const value = lookup(tree, key);
        return typeof value !== 'string' || value.trim() === '';
      });
      expect(missing).toEqual([]);
    });
  }
});
