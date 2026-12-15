/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Reading an item's timestamp, once, for the rows, the pane and the date bands
 * of the list. API timestamps without an offset (SQLite) are UTC, and a value
 * that cannot be read is "undated", never silently filed under "Older".
 */

import { getCurrentLanguage, t } from '@/utils/i18n';
import type { TranslationKey } from '@/types/i18n';

/** The API timestamp without an offset (SQLite) is UTC; anything else keeps its own. */
export function parseTimestamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
  const date = new Date(zoned);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The most recent timestamp of an item, or null when it has none it can use. */
export function itemTimestamp(item: {
  updated_at?: string | null;
  created_at?: string | null;
}): Date | null {
  return parseTimestamp(item.updated_at) ?? parseTimestamp(item.created_at);
}

/** "Today", else day and month, else day, month and year. */
export function formatRowDate(date: Date, now: Date = new Date()): string {
  if (date.toDateString() === now.toDateString()) return t('library.row.today');
  return new Intl.DateTimeFormat(getCurrentLanguage() || 'en', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}

/** The date cell of a row: a formatted day, or "No date" for an unreadable one. */
export function formatRowDateOrDash(value: string | null | undefined, now?: Date): string {
  const date = parseTimestamp(value);
  return date ? formatRowDate(date, now) : t('library.row.undated');
}

export type DateGroup = 'today' | 'yesterday' | 'week' | 'month' | 'older' | 'undated';

const GROUP_KEYS: Record<DateGroup, TranslationKey> = {
  today: 'library.group.today',
  yesterday: 'library.group.yesterday',
  week: 'library.group.week',
  month: 'library.group.month',
  older: 'library.group.older',
  undated: 'library.group.undated',
};

/** The translated title of a date band. */
export function dateGroupLabel(group: DateGroup): string {
  return t(GROUP_KEYS[group]);
}

/** Midnight local time of `date`, moved by whole calendar days. */
function startOfDay(date: Date, addDays = 0): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + addDays).getTime();
}

/**
 * The band of an item by its update date, by calendar day (so longer and
 * daylight-saving days still count as one day).
 *
 * Only `updated_at` places a row: the server sorts by it (undated last) and
 * the list shows that order, so a row created a minute ago but never updated
 * belongs in the last band, not at the top of "Older". A missing or
 * unreadable update gets its own "undated" band.
 */
export function dateGroup(value: string | null | undefined, now: Date): DateGroup {
  const date = parseTimestamp(value);
  if (!date) return 'undated';
  const today = startOfDay(now);
  const time = date.getTime();
  if (time >= today) return 'today';
  if (time >= startOfDay(now, -1)) return 'yesterday';
  if (time >= startOfDay(now, -7)) return 'week';
  if (time >= startOfDay(now, -30)) return 'month';
  return 'older';
}

/** Newest first; two items with the same time fall back to their id. */
export function compareByRecency(
  left: { id: number | string; updated_at?: string | null; created_at?: string | null },
  right: { id: number | string; updated_at?: string | null; created_at?: string | null }
): number {
  const byTime =
    (itemTimestamp(right)?.getTime() ?? -Infinity) - (itemTimestamp(left)?.getTime() ?? -Infinity);
  return byTime || Number(right.id) - Number(left.id);
}
