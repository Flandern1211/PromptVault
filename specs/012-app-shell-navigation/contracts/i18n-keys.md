# Contract: Translation keys

**Feature**: 012-app-shell-navigation

All keys must exist in `en`, `fr`, `es` and `de` (`src/web/static/locales/*.json`). `locale-parity.test.ts` enforces coverage: every key used by a template resolves in each locale, and the `search.*` count keys define every plural category the locale needs. The key sets are not identical: `fr` and `es` carry extra `_many` plural keys (see spec.md Known deviations). Typed `t('…')` calls are used in TypeScript (constitution IV).

## Added

| Key | English |
|---|---|
| `nav.views.library` | Library |
| `nav.views.favorites` | Favorites |
| `nav.views.sharedWithMe` | Shared with me |
| `nav.views.skills` | Skills |
| `nav.settings` | Settings |
| `nav.organize` | Organize |
| `nav.adminSections` | Admin |
| `nav.documentationExternal` | Documentation (opens the documentation site) |
| `accessibility.labels.primaryNavigation` | Primary |
| `accessibility.labels.settingsMenu` | Settings |
| `accessibility.labels.accountMenu` | Account |
| `accessibility.labels.adminSections` | Admin sections |
| `accessibility.labels.language` | Language |
| `views.library.empty` | No items yet. Create a prompt or import a skill to get started. |
| `views.favorites.empty` | No favorites yet. Use the star on a prompt or skill to keep it here. |
| `views.shared.empty` | Nothing has been shared with you yet. |
| `views.skills.empty` | No skills yet. Use New, then Import skill, to add one. |
| `views.resultCount_one`, `views.resultCount_other` | `{{count}} item`, `{{count}} items`. `fr` and `es` add `views.resultCount_many`; `de` has only `_one` and `_other`. |
| `views.library.title` | Library |
| `views.favorites.title` | Favorites |
| `views.shared.title` | Shared with me |
| `views.skills.title` | Skills |

## Changed text (key kept)

| Key | Old | New |
|---|---|---|
| `nav.backupManagement` | Backup | Backups |
| `nav.logout` | Logout | Log out |

## Removed (when no template or script uses them)

`nav.showFavorites`, `nav.showAll`, `nav.more` and `sharing.shared_with_me` were removed from all four locales. `nav.backToMain` was removed in a later change, once the signed-out mobile drawer stopped using it (spec.md Known deviations). Each removal is verified with a repository-wide search first, and removed from all four locales together so parity holds.

## Document titles of the four views

The source of each library page has a static English `<title>` (`PromptVault - Library`, `- Favorites`, `- Shared with me`, `- Skills`) as the fallback. Once the language is loaded the client sets `document.title` to `PromptVault - ` followed by `t('views.<view>.title')` (FR-025, FR-030). Other pages keep their existing static titles; they are not new strings.

## Reused existing keys

`nav.new`, `nav.newPrompt`, `nav.importSkill`, `nav.importExport`, `nav.profile`, `nav.admin`, `nav.language`, `nav.account`, `nav.menu`, `nav.skipToMainContent`, `nav.filters`, `nav.caseSensitive`, `nav.clearFilters`, `nav.documentation`, `admin.nav.users`, `admin.nav.sessions`, `categories`/`tags` labels for the Organize links, `accessibility.labels.openMenu`, `accessibility.labels.closeSidebar`.
