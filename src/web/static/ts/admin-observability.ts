// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { initI18n, updateStaticTranslations } from '@/utils/i18n';
import { initSecondaryNav } from '@/utils/secondary-nav';

initI18n(() => {
  updateStaticTranslations();
  initSecondaryNav({ component: 'admin-observability', requireAuth: true });
});
