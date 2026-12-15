/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: vi.fn((key: string) => key), language: 'en' } }));

import type { AdminUser } from '../types';
import { getAccountStatus, getStatusBadgeClass, getStatusText } from '../list';

const user = (overrides: Partial<AdminUser> = {}): AdminUser => ({
  id: 'u1',
  username: 'user',
  email: 'user@example.com',
  role: 'viewer',
  is_active: true,
  email_verified: true,
  ...overrides,
});

describe('admin account status', () => {
  it('shows a pending account deletion before the generic active state', () => {
    const pending = user({ deletion_requested_at: '2026-12-16T00:00:00Z' });
    expect(getAccountStatus(pending)).toBe('deletion');
    expect(getStatusText(pending)).toBe('admin.users.status.deletion');
    expect(getStatusBadgeClass(pending)).toBe('bg-warning-soft text-warning');
  });

  it('keeps the existing status precedence for locked and inactive users', () => {
    expect(
      getAccountStatus(
        user({
          locked_until: '2999-01-01T00:00:00Z',
          deletion_requested_at: '2026-12-16T00:00:00Z',
        })
      )
    ).toBe('locked');
    expect(getAccountStatus(user({ is_active: false }))).toBe('inactive');
    expect(getAccountStatus(user())).toBe('active');
  });
});
