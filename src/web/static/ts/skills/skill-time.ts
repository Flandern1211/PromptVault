/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Timestamp formatting for skill metadata and version history.
 *
 * Reuses `app/dates.ts` `parseTimestamp` so offset-less SQLite timestamps are
 * treated as UTC and strings that already carry `Z` or `+HH:MM` are not
 * double-suffixed. Returns null (never a placeholder like "Unknown date")
 * when the value is missing or unreadable.
 */

import { parseTimestamp } from '@/app/dates';
import { getCurrentLanguage } from '@/utils/i18n';

export interface FormattedTime {
  /** Localised medium date + short time, e.g. "Dec 20, 2026, 10:00 AM". */
  absolute: string;
  /** Localised short relative phrase, e.g. "2 hours ago". */
  relative: string;
  /** Compact MM-DD HH:mm for dense list rows. */
  short: string;
  /** ISO string for `<time datetime>`. */
  iso: string;
  /** Full local date/time with time zone for tooltips. */
  full: string;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function formatSkillTimestamp(value: string | null | undefined): FormattedTime | null {
  const date = parseTimestamp(value);
  if (!date) return null;
  const locale = getCurrentLanguage() || 'en';
  const absolute = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
  const full = new Intl.DateTimeFormat(locale, {
    dateStyle: 'full',
    timeStyle: 'long',
  }).format(date);

  const diffMs = date.getTime() - Date.now();
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const absSec = Math.abs(diffMs) / 1000;
  let relative: string;
  if (absSec < 60) relative = rtf.format(0, 'second');
  else if (absSec < 3600) relative = rtf.format(Math.round(diffMs / 60000), 'minute');
  else if (absSec < 86400) relative = rtf.format(Math.round(diffMs / 3600000), 'hour');
  else relative = rtf.format(Math.round(diffMs / 86400000), 'day');

  const short = `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return { absolute, relative, short, iso: date.toISOString(), full };
}
