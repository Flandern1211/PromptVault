/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

export interface TagInfo {
  name: string;
  count: number;
  color?: string | null;
}

export interface CategoryItem {
  name: string;
  color?: string | null;
}

export interface TagItem {
  name: string;
  color?: string | null;
  usage_count?: number | null;
  count?: number | null;
}

export type { BulkDeleteResponse } from '@/types/api/responses';

export type PromptId = string;

export type PromptFieldError = {
  fieldId: string;
  errorId: string;
  messageKey: import('@/types/i18n').TranslationKey;
};
