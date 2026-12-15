# Data Model: App Shell with Persistent Navigation

**Feature**: 012-app-shell-navigation

This feature adds **no persisted data**: no table, column, migration or stored preference changes (constitution principle V is not engaged). The "model" below is the in-memory contract between the page routes, the shell template and the client script.

## Navigation item (template data)

| Field | Type | Rules |
|---|---|---|
| `key` | string | Stable id: `library`, `favorites`, `shared`, `skills`, `categories`, `tags`, `import-export`, `backups`, `profile`, `admin`, `admin-users`, `admin-sessions`, `docs`. |
| `href` | string | Real address. Library views: `/`, `/favorites`, `/shared`, `/skills`. Others as today (`/manage-categories`, `/manage-tags`, `/import-export`, `/backup-management`, `/auth/profile`, `/admin/users`, `/admin/sessions`). `docs` is the external documentation portal link. |
| `group` | enum | `primary` \| `settings` \| `admin-sections` \| `account`. |
| `label_key` | string | i18n key (see `contracts/i18n-keys.md`). |
| `visibility` | enum | `everyone` \| `auth-only` (hidden when authentication is disabled) \| `admin-only` (revealed after the role check). |
| `requires_online` | bool | True for every page that is unavailable offline (Organize, Import/Export, Backups, Profile, Admin, admin sections). |

The list is a static table in the shell macro, not a database entity.

## Library view

| Value | Page address | Base filter applied by the client | Navigation item |
|---|---|---|---|
| `library` | `/` | none | Library |
| `favorites` | `/favorites` | `favorites = true` | Favorites |
| `shared` | `/shared` | `sharedWithMe = true` (`filter=shared-with-me`) | Shared with me |
| `skills` | `/skills` | `itemType = 'skill'` (`item_type=skill`) | Skills |

State rules:
- Exactly one view is active per page load. It is fixed for that page and set from the server-rendered `data-library-view` attribute on `<main>`.
- Search text, category, tag and case sensitivity remain free facets inside the view (FR-009). Type (all/prompt/skill) is a facet on `library`, `favorites` and `shared`, and hidden on `skills`.
- **Clear all filters** resets facets only; the base filter of the view survives.
- A signed-out visitor requesting any view is redirected to `/auth/login` with the same no-store headers as `/`. In anonymous mode (`AUTH_ENABLED=false`) all views are served, except `/shared`, which redirects to `/` because sharing needs accounts.

## Shell context (passed by each page route)

| Field | Type | Meaning |
|---|---|---|
| `view` | `library\|favorites\|shared\|skills\|None` | Which primary item is current. `None` on non-library pages. |
| `section` | `settings\|admin\|None` | Which group trigger is current. Admin pages use `admin`, which also marks the Settings trigger and shows the Admin sections band. |
| `item` | string or `None` | The `key` of the page inside its group, to mark in the menu, the band and the drawer. |
| `auth_enabled` | bool | Already provided to templates; hides auth-only items when false. |
| `is_admin_page` | bool | True on `/admin/*`; the Admin entry renders visible without waiting for the role check. |

## Client globals

- `data-library-view` on `<main id="main-content">` (read once at start, then folded into `searchState`).
- `window.__AUTH_ENABLED__` (existing).
- `window.__requireOnlineNav(path)` (existing), now also called by the delegated handler for links marked `data-requires-online`.

## Invariants

1. Exactly one `header[role="banner"]` per signed-in page, containing the shared shell.
2. At most one primary item has `aria-current="page"`; the Settings trigger is marked only when `section` is set.
3. Desktop navigation and drawer are never both exposed to assistive technology (the inactive one is `hidden`/`inert`, per FR-028).
4. No page contains `data-i18n="nav.backToMain"` (FR-003), signed in or out.
