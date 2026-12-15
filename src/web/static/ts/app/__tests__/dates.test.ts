/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it, vi } from 'vitest';
vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => `tr:${key}`), language: 'en' } }));
import {
  compareByRecency,
  dateGroup,
  dateGroupLabel,
  formatRowDate,
  formatRowDateOrDash,
  itemTimestamp,
  parseTimestamp,
} from '../dates';
describe('parseTimestamp', () => {
  it('reads an offset-less API timestamp as UTC and keeps a stated offset', () => {
    expect(parseTimestamp('2026-12-02T14:05:00')?.toISOString()).toBe('2026-12-02T14:05:00.000Z');
    expect(parseTimestamp('2026-12-02T14:05:00+02:00')?.toISOString()).toBe(
      '2026-12-02T12:05:00.000Z'
    );
  });
  it('returns null for a missing or unreadable value', () => {
    expect(parseTimestamp(null)).toBeNull();
    expect(parseTimestamp(undefined)).toBeNull();
    expect(parseTimestamp('')).toBeNull();
    expect(parseTimestamp('nonsense')).toBeNull();
  });
});
describe('itemTimestamp', () => {
  it('prefers the update, then the creation, then nothing', () => {
    expect(
      itemTimestamp({
        updated_at: '2026-12-03T00:00:00',
        created_at: '2026-12-01T00:00:00',
      })?.getUTCDate()
    ).toBe(3);
    expect(
      itemTimestamp({ updated_at: null, created_at: '2026-12-01T00:00:00' })?.getUTCDate()
    ).toBe(1);
    // An unreadable update falls back to the readable creation date.
    expect(
      itemTimestamp({ updated_at: 'bad', created_at: '2026-12-01T00:00:00' })?.getUTCDate()
    ).toBe(1);
    expect(itemTimestamp({ updated_at: null, created_at: null })).toBeNull();
  });
});
describe('row dates', () => {
  const now = new Date(2026, 11, 8, 15, 0);
  it('says Today, then day and month, then adds the year', () => {
    expect(formatRowDate(new Date(2026, 11, 8, 1, 0), now)).toBe('tr:library.row.today');
    expect(formatRowDate(new Date(2026, 10, 27), now)).toBe('Nov 27');
    expect(formatRowDate(new Date(2025, 10, 27), now)).toBe('Nov 27, 2025');
  });
  it('shows an explicit fallback for an unreadable date', () => {
    expect(formatRowDateOrDash(undefined, now)).toBe('tr:library.row.undated');
    expect(formatRowDateOrDash('nonsense', now)).toBe('tr:library.row.undated');
  });
});
describe('date groups', () => {
  const now = new Date(2026, 11, 8, 15, 0);
  const at = (daysAgo: number): string =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 9).toISOString();
  it('bands a timestamp by calendar day', () => {
    expect(dateGroup(at(0), now)).toBe('today');
    expect(dateGroup(at(1), now)).toBe('yesterday');
    expect(dateGroup(at(4), now)).toBe('week');
    expect(dateGroup(at(20), now)).toBe('month');
    expect(dateGroup(at(90), now)).toBe('older');
  });
  it('puts a missing or unreadable timestamp in its own band, not Older', () => {
    expect(dateGroup(null, now)).toBe('undated');
    expect(dateGroup(undefined, now)).toBe('undated');
    expect(dateGroup('nonsense', now)).toBe('undated');
    expect(dateGroupLabel('undated')).toBe('tr:library.group.undated');
    expect(dateGroupLabel('older')).toBe('tr:library.group.older');
  });
  it('counts calendar days on a daylight-saving day', () => {
    // 29 March 2026 is 23 hours long in Europe: a fixed 86 400 000 ms window
    // would push its first hour a band too far back.
    const spring = new Date(2026, 2, 29, 0, 30);
    const previous = new Date(2026, 2, 28, 0, 15).toISOString();
    expect(dateGroup(previous, spring)).toBe('yesterday');
  });
});
describe('compareByRecency', () => {
  it('orders newest first and breaks equal times by id', () => {
    const items = [
      { id: 1, updated_at: '2026-12-01T00:00:00' },
      { id: 3, updated_at: '2026-12-02T00:00:00' },
      { id: 2, updated_at: '2026-12-02T00:00:00' },
      { id: 9, updated_at: null, created_at: null },
    ];
    expect([...items].sort(compareByRecency).map((item) => item.id)).toEqual([3, 2, 1, 9]);
  });
});
