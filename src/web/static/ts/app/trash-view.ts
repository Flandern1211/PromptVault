/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { createModal } from '@components';
import { APIRequestError, apiDelete, apiGet, apiPost } from '@/utils/api';
import { confirmAsync } from '@/utils/dialogs';
import { getCurrentLanguage, t } from '@/utils/i18n';
import { showNotification } from '@/utils/notifications';
import { reportAppIssue } from './shared';

interface TrashItem {
  id: number;
  item_type: 'prompt' | 'skill';
  title: string;
  trashed_at: string;
  days_remaining: number;
  version_count: number;
  operation_id: string;
}

interface TrashPage {
  items: TrashItem[];
  total: number;
}

const pageSize = 25;

function button(label: string, handler: () => void, danger = false): HTMLButtonElement {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  control.className =
    'min-h-11 rounded-md border px-3 text-sm font-medium ' +
    (danger
      ? 'border-danger text-danger hover:bg-danger-soft dark:border-danger dark:text-danger dark:hover:bg-canvas'
      : 'border-line-strong text-ink hover:bg-raised dark:border-line-strong dark:text-ink dark:hover:bg-canvas');
  control.addEventListener('click', handler);
  return control;
}

export function openTrashView(refresh: () => Promise<void>): void {
  const content = document.createElement('div');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.className = 'text-sm text-ink-2 dark:text-ink';
  const list = document.createElement('ul');
  list.className = 'divide-y divide-line dark:divide-line-strong';
  const pagination = document.createElement('div');
  pagination.className = 'mt-4 flex flex-wrap gap-2';
  content.append(status, list, pagination);
  let offset = 0;
  let busy = false;
  let confirming = false;
  let closed = false;
  const modal = createModal({
    title: t('trash.title'),
    content,
    size: 'xl',
    showClose: false,
    actions: [{ label: t('trash.close'), onClick: () => dispose() }],
    onClose: () => {
      if (!confirming) dispose();
    },
  });

  function dispose(): void {
    closed = true;
    modal.element.remove();
  }

  async function load(): Promise<void> {
    status.textContent = t('messages.loading');
    let page: TrashPage;
    try {
      page = await apiGet<TrashPage>(`/api/trash?offset=${offset}&limit=${pageSize}`);
      if (page.items.length === 0 && offset > 0) {
        offset = Math.max(0, offset - pageSize);
        await load();
        return;
      }
    } catch {
      status.textContent = t('trash.loadError');
      pagination.replaceChildren(button(t('trash.retry'), () => void load()));
      return;
    }
    if (closed) return;
    const dateFormat = new Intl.DateTimeFormat(getCurrentLanguage(), { dateStyle: 'medium' });
    status.textContent = page.total === 0 ? t('trash.empty') : '';
    list.replaceChildren(
      ...page.items.map((item) => {
        const row = document.createElement('li');
        row.className = 'flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between';
        const description = document.createElement('div');
        description.className = 'min-w-0';
        const title = document.createElement('h3');
        title.className = 'break-words font-semibold text-ink dark:text-ink';
        title.textContent = item.title;
        const metadata = document.createElement('p');
        metadata.className = 'text-sm text-ink-2 dark:text-ink';
        const kind = t(item.item_type === 'skill' ? 'trash.skill' : 'trash.prompt');
        const deleted = dateFormat.format(new Date(item.trashed_at));
        metadata.textContent = [
          kind,
          deleted,
          t('trash.daysRemaining', { count: item.days_remaining }),
          t('trash.versions', { count: item.version_count }),
        ].join(' · ');
        description.append(title, metadata);
        const controls = document.createElement('div');
        controls.className = 'flex shrink-0 flex-wrap gap-2';
        controls.append(
          button(t('trash.restore'), () => void mutate(item, false)),
          button(t('trash.deletePermanently'), () => void mutate(item, true), true)
        );
        row.append(description, controls);
        return row;
      })
    );
    pagination.replaceChildren();
    if (offset > 0) {
      pagination.append(
        button(t('trash.previous'), () => {
          offset -= pageSize;
          void load();
        })
      );
    }
    if (offset + pageSize < page.total) {
      pagination.append(
        button(t('trash.next'), () => {
          offset += pageSize;
          void load();
        })
      );
    }
  }

  async function mutate(item: TrashItem, permanent: boolean): Promise<void> {
    if (busy) return;
    busy = true;
    const control = document.activeElement;
    try {
      if (permanent) {
        confirming = true;
        modal.close();
        const confirmed = await confirmAsync({
          title: t('trash.deletePermanently'),
          message: t('trash.permanentConfirmation', {
            title: item.title,
            count: item.version_count,
          }),
          confirmLabel: t('trash.deletePermanently'),
          cancelLabel: t('actions.cancel'),
          destructive: true,
          showClose: false,
        });
        confirming = false;
        modal.open();
        if (control instanceof HTMLElement) control.focus();
        if (!confirmed) return;
        await apiDelete(`/api/trash/${item.id}`, { operation_id: item.operation_id });
      } else {
        await apiPost(`/api/trash/${item.id}/restore`);
        try {
          await refresh();
        } catch (error) {
          reportAppIssue('trash-restore-refresh', error);
        }
      }
      showNotification(t(permanent ? 'trash.deleted' : 'trash.restored'), 'success');
      await load();
      focusAfterRefresh();
    } catch (error) {
      const stale = error instanceof APIRequestError && [404, 409].includes(error.status);
      showNotification(t(stale ? 'trash.stale' : 'trash.actionError'), 'error');
      if (stale) {
        await load();
        focusAfterRefresh();
      }
    } finally {
      busy = false;
    }
  }

  function focusAfterRefresh(): void {
    if (!closed && !modal.element.contains(document.activeElement)) {
      modal.element.querySelector<HTMLButtonElement>('button')?.focus();
    }
  }

  document.body.append(modal.element);
  modal.open();
  void load();
}
